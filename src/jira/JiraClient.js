import { JiraUrlValidator } from '../validation/JiraUrlValidator.js';
import { JiraAuthProvider } from '../auth/JiraAuthProvider.js';
import { getLocalDateKey } from '../worklog/worklogUtils.js';
import { formatJiraDateTime, plainTextToAdf } from '../worklog/worklogEdit.js';
import { ISSUE_SUGGESTION_LIMIT, parseIssueKeyQuery, buildIssueKeySuggestionJql, rankIssueKeyMatches } from './issueKeySearch.js';
import { buildActiveIssuesJql, isInProgress, hasWorklogBetween } from './activeIssues.js';
import { parseUserPickerFields } from './assignmentFields.js';
import { buildWorklogHistoryJql } from './worklogHistory.js';
import {
  parseSingleSelectFields, parseNamedValues, parseFieldSuggestions, CUSTOM_VIEW_RESULT_LIMIT,
  parseEpicSupport, epicLinkFieldId, searchEpicsJql, toEpicValues, EPIC_SUGGESTION_LIMIT
} from './customViews.js';

/**
 * Checks whether a worklog was logged by the given user. Compares the strongest
 * identifier both sides have: accountId (Cloud), then username or user key
 * (Data Center / Server), then display name, then email.
 *
 * @param {object} worklog
 * @param {{ accountId?: string, name?: string, key?: string, displayName?: string, emailAddress?: string }} user
 * @returns {boolean}
 */
export function isWorklogByUser(worklog, user) {
  if (!worklog) return false;
  if (!worklog.author) {
    // If Jira omitted the author object, we trust the JQL search which filtered worklogAuthor = currentUser()
    return true;
  }

  return isSameUser(worklog.author, user);
}

/**
 * Checks whether a Jira user object (a worklog author, an issue assignee) is the given user, by
 * the strongest identifier both sides have, as isWorklogByUser() does.
 *
 * @param {object | null | undefined} person
 * @param {{ accountId?: string, name?: string, key?: string, displayName?: string, emailAddress?: string }} user
 * @returns {boolean}
 */
export function isSameUser(person, user) {
  if (!person || !user) return false;

  // Cloud: Match by accountId
  if (user.accountId && person.accountId) {
    return person.accountId === user.accountId;
  }

  // Server/DC: Match by username
  if (user.name && person.name) {
    return person.name.toLowerCase() === user.name.toLowerCase();
  }

  // Server/DC: Match by user key
  if (user.key && person.key) {
    return person.key === user.key;
  }

  // Display Name match fallback
  if (user.displayName && person.displayName) {
    return person.displayName.trim().toLowerCase() === user.displayName.trim().toLowerCase();
  }

  // Email match fallback
  if (user.emailAddress && person.emailAddress) {
    return person.emailAddress.trim().toLowerCase() === user.emailAddress.trim().toLowerCase();
  }

  return false;
}

/**
 * Reduces a Jira issue `status` field to the name and status category key shown in the UI.
 * Cloud and Data Center / Server both return `{ name, statusCategory: { key } }`, where the
 * category key is `new`, `indeterminate`, `done`, or (for unmapped statuses) `undefined`.
 *
 * @param {object} [status]
 * @returns {{ name: string, categoryKey: string } | null} Null when the status has no name
 */
export function toIssueStatus(status) {
  const name = typeof status?.name === 'string' ? status.name.trim() : '';
  if (!name) return null;

  const categoryKey = status.statusCategory?.key;
  return { name, categoryKey: typeof categoryKey === 'string' ? categoryKey : '' };
}

/**
 * JiraClient
 * Centralized Jira REST API client for connection verification and API operations.
 *
 * Security Guarantees:
 * - Credentials are only sent in standard HTTP Authorization headers, never in URLs.
 * - Outgoing URLs are strictly checked against the configured Jira base origin.
 * - Sensitive values (tokens, credentials, auth headers) are never logged or exposed in error messages.
 * - Request timeouts prevent hanging requests.
 */
export class JiraClient {
  #baseUrl;
  #authProvider;
  #fetchFn;
  #timeoutMs;
  #currentUser = null;
  // The identity request in flight, shared by concurrent getCurrentUser() calls.
  #currentUserRequest = null;

  /**
   * @param {string} baseUrl - Validated Jira base URL (e.g. https://company.atlassian.net)
   * @param {JiraAuthProvider} authProvider - Authentication provider
   * @param {object} [options]
   * @param {typeof fetch} [options.fetchFn] - Custom fetch function (useful for tests)
   * @param {number} [options.timeoutMs] - Request timeout in milliseconds (default: 15000)
   */
  constructor(baseUrl, authProvider, options = {}) {
    if (!authProvider || !(authProvider instanceof JiraAuthProvider)) {
      throw new Error('A valid JiraAuthProvider instance is required.');
    }

    this.#baseUrl = baseUrl;
    this.#authProvider = authProvider;
    this.#fetchFn = options.fetchFn || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    this.#timeoutMs = options.timeoutMs || 15000;
  }

  get baseUrl() {
    return this.#baseUrl;
  }

  get deploymentType() {
    return this.#authProvider.getDeploymentType();
  }

  /**
   * Returns the REST API path for a resource: v3 on Jira Cloud, v2 on Data Center / Server.
   * @param {string} resource - e.g. `issue/ABC-1/worklog`
   * @returns {string}
   */
  #apiPath(resource) {
    return `/rest/api/${this.deploymentType === 'cloud' ? '3' : '2'}/${resource}`;
  }

  /**
   * Requests a path and, if a v3 path returns 404, retries the same resource on v2.
   *
   * @param {string} path
   * @param {object} [options]
   * @param {boolean} [options.keepOriginalUnlessOk=false] - Only use the v2 response if it succeeds
   * @param {AbortSignal} [options.signal] - Cancels the request
   * @returns {Promise<{ response: Response, path: string }>}
   */
  async #requestWithV2Fallback(path, { keepOriginalUnlessOk = false, signal } = {}) {
    const response = await this.#request(path, { signal });

    if (response.status === 404 && path.startsWith('/rest/api/3/')) {
      const fallbackPath = path.replace('/rest/api/3/', '/rest/api/2/');
      const fallbackResponse = await this.#request(fallbackPath, { signal });
      if (!keepOriginalUnlessOk || fallbackResponse.ok) {
        return { response: fallbackResponse, path: fallbackPath };
      }
    }

    return { response, path };
  }

  /**
   * Maps a Jira `/myself` response to the user profile shape used by the app.
   * @param {object} data
   */
  #toUser(data) {
    return {
      displayName: data.displayName || data.name || 'Jira User',
      emailAddress: data.emailAddress || (this.deploymentType === 'cloud' && 'email' in this.#authProvider ? this.#authProvider.email : ''),
      name: data.name || '',
      accountId: data.accountId || '',
      key: data.key || '',
      active: data.active !== undefined ? data.active : true
    };
  }

  /**
   * Builds an absolute URL for a given Jira REST API path, verifying origin integrity.
   *
   * @param {string} path - API endpoint path (e.g. /rest/api/3/myself)
   * @returns {string} Fully qualified URL
   */
  #resolveApiUrl(path) {
    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    const targetUrl = `${this.#baseUrl}${cleanPath}`;

    // Security check: Target must stay on the exact same origin as the validated baseUrl
    if (!JiraUrlValidator.isSameOrigin(targetUrl, this.#baseUrl)) {
      throw new Error('Security violation: Target URL origin does not match configured Jira Base URL.');
    }

    return targetUrl;
  }

  /**
   * Executes an authenticated HTTP request to the Jira API.
   *
   * @param {string} path
   * @param {RequestInit} [options] - `signal` cancels the request; it then rejects with the
   *   AbortError rather than a timeout error
   * @returns {Promise<Response>}
   */
  async #request(path, options = {}) {
    if (!this.#fetchFn) {
      throw new Error('Fetch API is not available.');
    }

    const { signal: callerSignal, ...requestOptions } = options;
    const url = this.#resolveApiUrl(path);
    const authHeaders = await this.#authProvider.getAuthHeaders();

    const headers = {
      'Accept': 'application/json',
      // Standard Atlassian header to bypass CSRF/XSRF checks on REST endpoints
      'X-Atlassian-Token': 'no-check',
      ...authHeaders,
      ...(requestOptions.headers || {})
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.#timeoutMs);
    const abortFromCaller = () => controller.abort();
    if (callerSignal?.aborted) controller.abort();
    callerSignal?.addEventListener('abort', abortFromCaller, { once: true });

    try {
      const response = await this.#fetchFn(url, {
        ...requestOptions,
        headers,
        // Authenticate with the token only. Browser session cookies for the Jira host
        // (sent by Firefox for extension requests) can override the token and make Jira
        // answer with an HTML login/error page instead of JSON.
        credentials: 'omit',
        signal: controller.signal
      });
      return response;
    } catch (err) {
      if (err.name === 'AbortError' && !callerSignal?.aborted) {
        const timeoutError = new Error(`Request timed out after ${this.#timeoutMs / 1000} seconds.`);
        timeoutError.code = 'TIMEOUT';
        throw timeoutError;
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
      callerSignal?.removeEventListener('abort', abortFromCaller);
    }
  }

  /**
   * Tests the connection to the Jira instance using the configured provider.
   *
   * For Jira Cloud: tests /rest/api/3/myself (with fallback to /rest/api/2/myself).
   * For Jira Data Center / Server: tests /rest/api/2/myself and fetches serverInfo.
   *
   * @returns {Promise<{
   *   success: boolean,
   *   user?: {
   *     displayName: string,
   *     emailAddress?: string,
   *     name?: string,
   *     accountId?: string,
   *     active?: boolean
   *   },
   *   serverInfo?: {
   *     version?: string,
   *     deploymentType?: string,
   *     serverTitle?: string
   *   },
   *   error?: string,
   *   errorType?: string,
   *   statusCode?: number,
   *   testedAt: string
   * }>}
   */
  async testConnection() {
    const testedAt = new Date().toISOString();

    // 1. Validate Base URL
    const urlValidation = JiraUrlValidator.validate(this.#baseUrl);
    if (!urlValidation.isValid) {
      return {
        success: false,
        error: urlValidation.error || 'Invalid Base URL.',
        errorType: 'CONFIG_ERROR',
        testedAt
      };
    }

    // 2. Validate Credentials format
    const credValidation = this.#authProvider.validate();
    if (!credValidation.isValid) {
      return {
        success: false,
        error: credValidation.error || 'Invalid credentials.',
        errorType: 'CONFIG_ERROR',
        testedAt
      };
    }

    try {
      // Cloud fallback: if /rest/api/3/myself returns 404, use /rest/api/2/myself when it succeeds
      const { response } = await this.#requestWithV2Fallback(
        this.#authProvider.getIdentityEndpoint(),
        { keepOriginalUnlessOk: true }
      );

      // Check HTTP Status
      if (!response.ok) {
        return this.#handleHttpError(response, testedAt);
      }

      // Parse JSON
      let data;
      try {
        data = await response.json();
      } catch {
        return {
          success: false,
          error: 'Jira returned a response, but it was not valid JSON. Please verify your Jira Base URL.',
          errorType: 'INVALID_RESPONSE',
          statusCode: response.status,
          testedAt
        };
      }

      // Validate identity structure
      if (!data || typeof data !== 'object' || (!data.displayName && !data.name && !data.accountId)) {
        return {
          success: false,
          error: 'Connected, but the endpoint did not return a recognizable Jira user profile.',
          errorType: 'INVALID_RESPONSE',
          statusCode: response.status,
          testedAt
        };
      }

      const result = {
        success: true,
        deploymentType: this.deploymentType,
        user: this.#toUser(data),
        testedAt
      };

      this.#currentUser = result.user;

      // For Data Center / Server, attempt to fetch serverInfo for version details
      if (typeof this.#authProvider.getServerInfoEndpoint === 'function') {
        try {
          const serverInfoResponse = await this.#request(this.#authProvider.getServerInfoEndpoint());
          if (serverInfoResponse.ok) {
            const serverInfoData = await serverInfoResponse.json();
            result.serverInfo = {
              version: serverInfoData.version || '',
              deploymentType: serverInfoData.deploymentType || 'Server / Data Center',
              serverTitle: serverInfoData.serverTitle || ''
            };
          }
        } catch {
          // Failure to get serverInfo is non-fatal if myself endpoint succeeded
        }
      }

      return result;
    } catch (err) {
      return this.#handleException(err, testedAt);
    }
  }

  /**
   * Parses a Jira REST response body as JSON, failing with a clear message when the
   * server returns something else (e.g. an HTML login page served by SSO or a proxy).
   *
   * @param {Response} response
   * @param {string} path - Endpoint path, used in the error message
   * @returns {Promise<any>}
   */
  async #parseJson(response, path) {
    try {
      return await response.json();
    } catch {
      const endpoint = path.split('?')[0];
      throw new Error(
        `Jira returned a non-JSON response for ${endpoint} (HTTP ${response.status}). ` +
        'This usually means a login or SSO page was served instead of the REST API. ' +
        'Verify your token and Jira Base URL, or log out of Jira in this browser and retry.'
      );
    }
  }

  /**
   * Maps non-2xx HTTP responses to meaningful, user-friendly error messages.
   *
   * @param {Response} response
   * @param {string} testedAt
   */
  async #handleHttpError(response, testedAt) {
    const status = response.status;
    let serverMessage = '';

    try {
      const errJson = await response.json();
      if (errJson.errorMessages && Array.isArray(errJson.errorMessages) && errJson.errorMessages.length > 0) {
        serverMessage = errJson.errorMessages.join('. ');
      } else if (errJson.message) {
        serverMessage = errJson.message;
      }
    } catch {
      // Body is not JSON (e.g. HTML 404 page from a reverse proxy)
    }

    if (status === 401) {
      return {
        success: false,
        statusCode: 401,
        error: this.deploymentType === 'cloud'
          ? 'Authentication failed (401 Unauthorized). Verify your Jira Cloud account email and Atlassian API token.'
          : 'Authentication failed (401 Unauthorized). Verify that your Personal Access Token (PAT) is active and valid.',
        errorType: 'AUTH_INVALID',
        serverMessage,
        testedAt
      };
    }

    if (status === 403) {
      return {
        success: false,
        statusCode: 403,
        error: 'Access forbidden (403 Forbidden). Your account may lack API access permissions, be deactivated, or Atlassian CAPTCHA verification may be triggered.',
        errorType: 'FORBIDDEN',
        serverMessage,
        testedAt
      };
    }

    if (status === 404) {
      return {
        success: false,
        statusCode: 404,
        error: 'Endpoint not found (404 Not Found). Verify your Jira Base URL (including any context path such as /jira) and Jira edition.',
        errorType: 'NOT_FOUND',
        serverMessage,
        testedAt
      };
    }

    if (status >= 500) {
      return {
        success: false,
        statusCode: status,
        error: `Jira server returned an internal error (${status}). The Jira instance may be down or experiencing issues.`,
        errorType: 'SERVER_ERROR',
        serverMessage,
        testedAt
      };
    }

    return {
      success: false,
      statusCode: status,
      error: `Unexpected response from Jira (${status}${serverMessage ? ': ' + serverMessage : ''}).`,
      errorType: 'HTTP_ERROR',
      serverMessage,
      testedAt
    };
  }

  /**
   * Maps fetch exceptions (network errors, aborts, CORS) to clear user guidance.
   *
   * @param {Error} err
   * @param {string} testedAt
   */
  #handleException(err, testedAt) {
    if (err.code === 'TIMEOUT') {
      return {
        success: false,
        error: `Connection timed out after ${this.#timeoutMs / 1000} seconds. Please verify the Jira server URL and network accessibility.`,
        errorType: 'TIMEOUT',
        testedAt
      };
    }

    // Network / CORS / Security fetch error
    const message = err.message || '';

    // In Chrome Extensions, missing host permission or CORS throws TypeError: Failed to fetch
    if (err instanceof TypeError || message.includes('Failed to fetch') || message.includes('NetworkError')) {
      return {
        success: false,
        error: 'Unable to reach the Jira server. Please verify the Base URL, check your network connection, and ensure extension host permissions are granted.',
        errorType: 'NETWORK_ERROR',
        testedAt
      };
    }

    return {
      success: false,
      error: `Connection failed: ${message}`,
      errorType: 'UNKNOWN_ERROR',
      testedAt
    };
  }

  /**
   * Retrieves the authenticated user's profile details.
   * Caches the user profile in memory after the first successful lookup.
   *
   * @returns {Promise<{
   *   displayName: string,
   *   emailAddress?: string,
   *   name?: string,
   *   accountId?: string,
   *   key?: string,
   *   active?: boolean
   * }>}
   */
  async getCurrentUser() {
    if (this.#currentUser) {
      return this.#currentUser;
    }

    // The week's worklogs and My Work load at the same time: one request serves both.
    this.#currentUserRequest ??= (async () => {
      const { response, path } = await this.#requestWithV2Fallback(this.#authProvider.getIdentityEndpoint());

      if (!response.ok) {
        const err = await this.#handleHttpError(response, new Date().toISOString());
        throw new Error(err.error || 'Failed to retrieve authenticated Jira user profile.');
      }

      this.#currentUser = this.#toUser(await this.#parseJson(response, path));
      return this.#currentUser;
    })().finally(() => {
      this.#currentUserRequest = null;
    });
    return this.#currentUserRequest;
  }

  /**
   * Executes a JQL search query against the Jira REST API.
   *
   * Jira Cloud uses `/rest/api/3/search/jql`, which pages with `nextPageToken`
   * (the old `/rest/api/3/search` returns 410 Gone; see Atlassian CHANGE-2046).
   * Jira Data Center / Server uses `/rest/api/2/search`, which pages with `startAt`.
   *
   * @param {string} jql - JQL query string
   * @param {object} [options]
   * @param {number} [options.startAt=0] - Data Center / Server pagination offset
   * @param {string} [options.nextPageToken] - Jira Cloud pagination token
   * @param {number} [options.maxResults=50]
   * @param {string[]} [options.fields=['summary', 'worklog']]
   * @param {AbortSignal} [options.signal] - Cancels the request
   * @param {'strict' | 'warn'} [options.validateQuery] - Data Center / Server only: `warn` reports
   *   unknown values (such as issue keys that don't exist) as warnings instead of failing the search
   * @returns {Promise<{
   *   issues: Array<object>,
   *   startAt?: number,
   *   maxResults?: number,
   *   total?: number,
   *   nextPageToken?: string,
   *   isLast?: boolean
   * }>}
   */
  async searchIssues(jql, options = {}) {
    const isCloud = this.deploymentType === 'cloud';
    const startAt = Math.max(0, Number(options.startAt) || 0);
    const maxResults = Math.min(100, Math.max(1, Number(options.maxResults) || 50));
    const fields = Array.isArray(options.fields) && options.fields.length > 0
      ? options.fields
      : ['summary', 'worklog'];

    // Use GET rather than POST: Firefox attaches an `Origin: moz-extension://...` header
    // to extension POST requests, which Jira's XSRF protection (or a fronting proxy)
    // rejects with 403/400. GET requests are sent without it in both browsers.
    const params = new URLSearchParams({
      jql,
      maxResults: String(maxResults),
      fields: fields.join(',')
    });

    if (isCloud) {
      if (options.nextPageToken) {
        params.set('nextPageToken', options.nextPageToken);
      }
    } else {
      params.set('startAt', String(startAt));
      if (options.validateQuery) {
        params.set('validateQuery', options.validateQuery);
      }
    }

    const queryParams = params.toString();

    // Cloud fallback: if /rest/api/3/search/jql returns 404, fallback to /rest/api/2/search/jql
    const { response, path: endpoint } = await this.#requestWithV2Fallback(
      isCloud ? `/rest/api/3/search/jql?${queryParams}` : `/rest/api/2/search?${queryParams}`,
      { signal: options.signal }
    );

    if (!response.ok) {
      const err = await this.#handleHttpError(response, new Date().toISOString());
      const errorMsg = err.serverMessage
        ? `${err.error} (${err.serverMessage})`
        : (err.error || `Jira search request failed with status ${response.status}`);
      const error = new Error(errorMsg);
      error.status = response.status;
      throw error;
    }

    return await this.#parseJson(response, endpoint);
  }

  /**
   * Suggests issues for a partial issue key typed by the user, such as `ABC-3`: ABC-3 itself
   * first, then ABC-30, ABC-31, and so on. Only issues whose key is the typed key, or the typed
   * key followed by more digits, are returned, so `ABC-3086` never suggests ABC-308. Input that
   * isn't a partial key with at least one digit (see parseIssueKeyQuery()) returns no issues
   * without contacting Jira.
   *
   * Both editions run one bounded JQL search through searchIssues() (`/rest/api/3/search/jql`
   * on Cloud, `/rest/api/2/search` with `validateQuery=warn` on Data Center / Server), asking
   * only for `summary` and `status`. When the typed key isn't among the results, it's looked
   * up directly (`GET /issue/{key}`): that finds an issue reached by an old key after a move,
   * and, on Cloud, an issue created moments ago that the search index doesn't list yet.
   *
   * @param {string} query - As typed
   * @param {object} [options]
   * @param {number} [options.maxResults=10] - At most ISSUE_SUGGESTION_LIMIT
   * @param {AbortSignal} [options.signal] - Cancels the requests; the promise then rejects with an AbortError
   * @returns {Promise<Array<{ issueId: string, issueKey: string, issueSummary: string, issueStatus: object | null }>>}
   *   Rejects with a user-facing Error (with `status` for HTTP errors) when Jira can't be searched
   */
  async suggestIssuesByKey(query, { maxResults = ISSUE_SUGGESTION_LIMIT, signal } = {}) {
    const parsed = parseIssueKeyQuery(query);
    if (!parsed) return [];

    const limit = Math.min(ISSUE_SUGGESTION_LIMIT, Math.max(1, Number(maxResults) || ISSUE_SUGGESTION_LIMIT));
    const fields = ['summary', 'status'];
    const toSuggestion = (issue) => ({
      issueId: String(issue.id ?? ''),
      issueKey: String(issue.key ?? ''),
      issueSummary: issue.fields?.summary || '',
      issueStatus: toIssueStatus(issue.fields?.status)
    });

    try {
      let found = [];
      try {
        const result = await this.searchIssues(buildIssueKeySuggestionJql(parsed), {
          maxResults: limit, fields, signal, validateQuery: 'warn'
        });
        found = Array.isArray(result?.issues) ? result.issues.map(toSuggestion) : [];
      } catch (err) {
        // 400: none of the keys exist, or the project doesn't exist or isn't visible.
        if (err.status !== 400) throw err;
      }

      const matches = rankIssueKeyMatches(found, parsed);
      if (matches[0]?.issueKey === parsed.key) return matches.slice(0, limit);

      // The typed key itself wasn't found: ask for it directly. Jira answers with the issue
      // that key belongs to (under its current key, if it moved), so it goes first.
      const exact = await this.#getIssueIfVisible(parsed.key, fields, signal);
      if (!exact) return matches.slice(0, limit);
      const exactMatch = toSuggestion(exact);
      return [exactMatch, ...matches.filter((issue) => issue.issueKey !== exactMatch.issueKey)].slice(0, limit);
    } catch (err) {
      if (err.name === 'AbortError' || err.status) throw err;
      // Timeouts and network failures
      const { error, errorType } = this.#handleException(err, '');
      const wrapped = new Error(error);
      wrapped.errorType = errorType;
      throw wrapped;
    }
  }

  /**
   * Fetches one issue by key with the given fields, or null when it doesn't exist or the
   * user can't see it (Jira answers 404 for both). There is no v2 retry on 404 here,
   * because 404 is the expected answer for a key that doesn't exist.
   *
   * @param {string} issueKey
   * @param {string[]} fields
   * @param {AbortSignal} [signal]
   * @returns {Promise<object | null>}
   */
  async #getIssueIfVisible(issueKey, fields, signal) {
    const path = this.#apiPath(`issue/${encodeURIComponent(issueKey)}?${new URLSearchParams({ fields: fields.join(',') })}`);
    const response = await this.#request(path, { signal });

    if (response.status === 404) return null;
    if (!response.ok) {
      const err = await this.#handleHttpError(response, new Date().toISOString());
      const error = new Error(err.error || `Jira issue request failed with status ${response.status}`);
      error.status = response.status;
      throw error;
    }

    return await this.#parseJson(response, path);
  }

  /**
   * Fetches paginated worklogs for a specific Jira issue.
   *
   * @param {string} issueIdOrKey
   * @param {object} [options]
   * @param {number} [options.startAt=0]
   * @param {number} [options.maxResults=100]
   * @param {AbortSignal} [options.signal] - Cancels the request
   * @returns {Promise<{
   *   startAt: number,
   *   maxResults: number,
   *   total: number,
   *   worklogs: Array<object>
   * }>}
   */
  async getIssueWorklogs(issueIdOrKey, options = {}) {
    if (!issueIdOrKey) {
      throw new Error('An issue ID or issue key is required.');
    }

    const startAt = Math.max(0, Number(options.startAt) || 0);
    const maxResults = Math.min(100, Math.max(1, Number(options.maxResults) || 100));

    // Fallback from v3 to v2 if 404
    const { response, path: endpoint } = await this.#requestWithV2Fallback(
      this.#apiPath(`issue/${encodeURIComponent(issueIdOrKey)}/worklog?startAt=${startAt}&maxResults=${maxResults}`),
      { signal: options.signal }
    );

    if (!response.ok) {
      const err = await this.#handleHttpError(response, new Date().toISOString());
      const error = new Error(err.error || `Failed to fetch worklogs for issue ${issueIdOrKey}`);
      error.status = response.status;
      throw error;
    }

    return await this.#parseJson(response, endpoint);
  }

  /**
   * Updates an existing worklog in place (`PUT /issue/{issue}/worklog/{id}`). Only the
   * fields passed are sent; Jira leaves the others unchanged. The issue itself is not touched.
   *
   * @param {string} issueIdOrKey
   * @param {string} worklogId
   * @param {object} changes
   * @param {Date} [changes.started] - New start, sent with the local UTC offset
   * @param {number} [changes.timeSpentSeconds] - New duration; whole minutes, at least 60
   * @param {string} [changes.comment] - New comment text; sent as ADF on Jira Cloud
   * @returns {Promise<object>} The updated worklog returned by Jira
   */
  async updateWorklog(issueIdOrKey, worklogId, changes = {}) {
    if (!issueIdOrKey || !worklogId) {
      throw new Error('An issue and a worklog ID are required.');
    }

    const body = this.#worklogBody(changes);
    if (Object.keys(body).length === 0) {
      throw new Error('No worklog changes to save.');
    }

    const path = this.#worklogPath(issueIdOrKey, worklogId);
    const response = await this.#writeRequest(path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if (!response.ok) {
      throw await this.#worklogWriteError(response, 'edit');
    }

    return await this.#parseJson(response, path);
  }

  /**
   * Logs new work on an issue (`POST /issue/{issue}/worklog`). The issue itself is not
   * changed apart from the time Jira records against it.
   *
   * @param {string} issueIdOrKey
   * @param {object} worklog
   * @param {Date} worklog.started - Start, sent with the local UTC offset
   * @param {number} worklog.timeSpentSeconds - Duration; whole minutes, at least 60
   * @param {string} [worklog.comment] - Work description; sent as ADF on Jira Cloud
   * @returns {Promise<object>} The created worklog returned by Jira
   */
  async createWorklog(issueIdOrKey, worklog = {}) {
    if (!issueIdOrKey) {
      throw new Error('An issue is required.');
    }
    if (worklog.started === undefined || worklog.timeSpentSeconds === undefined) {
      throw new Error('A start time and a duration are required.');
    }

    const path = this.#apiPath(`issue/${encodeURIComponent(issueIdOrKey)}/worklog`);
    const response = await this.#writeRequest(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(this.#worklogBody(worklog))
    });

    if (!response.ok) {
      throw await this.#worklogWriteError(response, 'create');
    }

    return await this.#parseJson(response, path);
  }

  /**
   * Builds a worklog request body from the fields given; fields left undefined are omitted.
   *
   * @param {{ started?: Date, timeSpentSeconds?: number, comment?: string }} fields
   * @returns {object}
   */
  #worklogBody({ started, timeSpentSeconds, comment }) {
    const body = {};
    if (started !== undefined) {
      body.started = formatJiraDateTime(started);
    }
    if (timeSpentSeconds !== undefined) {
      if (!Number.isInteger(timeSpentSeconds) || timeSpentSeconds < 60) {
        throw new Error('Duration must be a whole number of seconds and at least 1 minute.');
      }
      body.timeSpentSeconds = timeSpentSeconds;
    }
    if (comment !== undefined) {
      body.comment = this.deploymentType === 'cloud' ? plainTextToAdf(comment) : String(comment);
    }
    return body;
  }

  /**
   * Deletes a worklog (`DELETE /issue/{issue}/worklog/{id}`).
   *
   * @param {string} issueIdOrKey
   * @param {string} worklogId
   * @returns {Promise<void>}
   */
  async deleteWorklog(issueIdOrKey, worklogId) {
    if (!issueIdOrKey || !worklogId) {
      throw new Error('An issue and a worklog ID are required.');
    }

    const response = await this.#writeRequest(this.#worklogPath(issueIdOrKey, worklogId), { method: 'DELETE' });

    if (!response.ok) {
      throw await this.#worklogWriteError(response, 'delete');
    }
  }

  /**
   * @param {string} issueIdOrKey
   * @param {string} worklogId
   * @returns {string}
   */
  #worklogPath(issueIdOrKey, worklogId) {
    return this.#apiPath(`issue/${encodeURIComponent(issueIdOrKey)}/worklog/${encodeURIComponent(worklogId)}`);
  }

  /**
   * Sends a write request, turning timeouts and network failures into errors with
   * user-facing messages and an `errorType` code.
   *
   * Write requests carry a non-browser User-Agent. Jira's additional XSRF check rejects a
   * POST that has a browser User-Agent unless its Origin is the Jira site itself, and
   * Firefox sends extension requests without such an Origin, so logging work failed there.
   * Atlassian's documented workaround is to send the request without a browser User-Agent.
   * Firefox honors this header; Chrome ignores it, which is fine because Chrome passes the check.
   *
   * @param {string} path
   * @param {RequestInit} options
   * @returns {Promise<Response>}
   */
  async #writeRequest(path, options) {
    try {
      return await this.#request(path, {
        ...options,
        headers: { 'User-Agent': 'Timesheet-for-Jira', ...(options.headers || {}) }
      });
    } catch (err) {
      const { error, errorType } = this.#handleException(err, '');
      const wrapped = new Error(error);
      wrapped.errorType = errorType;
      throw wrapped;
    }
  }

  /**
   * Builds the error for a failed worklog create, edit, or delete. Messages name the cause
   * (expired token, missing permission, worklog or issue gone) and include Jira's own reason.
   *
   * @param {Response} response
   * @param {'create' | 'edit' | 'delete'} action
   * @returns {Promise<Error>}
   */
  async #worklogWriteError(response, action) {
    const status = response.status;
    let serverMessage = '';

    // Read the body as text when possible, so a plain-text reason (such as Jira's
    // "XSRF check failed") isn't lost when the body isn't JSON.
    let raw = '';
    let body = null;
    try {
      if (typeof response.text === 'function') {
        raw = await response.text();
        body = JSON.parse(raw);
      } else {
        body = await response.json();
      }
    } catch {
      // Body is not JSON
    }

    if (body && typeof body === 'object') {
      const messages = [
        ...(Array.isArray(body.errorMessages) ? body.errorMessages : []),
        ...(body.errors && typeof body.errors === 'object' ? Object.values(body.errors) : []),
        ...(typeof body.message === 'string' ? [body.message] : [])
      ].filter((m) => typeof m === 'string' && m.trim());
      serverMessage = messages.join(' ');
    } else {
      // Short plain text only; an HTML error page says nothing useful here.
      const text = String(raw).trim();
      if (text && !text.startsWith('<') && text.length <= 200) serverMessage = text;
    }

    const withDetail = (message) => (serverMessage ? `${message} Jira says: ${serverMessage}` : message);
    let message;
    let errorType;

    if (status === 401) {
      errorType = 'AUTH_INVALID';
      message = 'Jira rejected your credentials. Your token may have expired or been revoked; update it in Settings.';
    } else if (status === 403 && /xsrf/i.test(serverMessage)) {
      errorType = 'XSRF';
      message = withDetail("Jira's cross-site request (XSRF) protection rejected the request, so nothing was changed.");
    } else if (status === 403) {
      errorType = 'FORBIDDEN';
      message = withDetail(action === 'create'
        ? "You don't have permission to log work on this issue in Jira."
        : `You don't have permission to ${action} this worklog in Jira.`);
    } else if (status === 404) {
      errorType = 'NOT_FOUND';
      message = action === 'create'
        ? 'This issue no longer exists in Jira, or you can no longer see it. Sync to refresh the week.'
        : 'This worklog no longer exists in Jira, or you can no longer see its issue. Sync to refresh the week.';
    } else if (status === 400) {
      errorType = 'INVALID';
      message = withDetail(`Jira didn't accept the ${{ create: 'worklog', edit: 'changes', delete: 'deletion' }[action]}.`);
    } else if (status >= 500) {
      errorType = 'SERVER_ERROR';
      message = `Jira returned a server error (${status}). Try again in a moment.`;
    } else {
      errorType = 'HTTP_ERROR';
      message = withDetail(`Unexpected response from Jira (${status}).`);
    }

    const err = new Error(message);
    err.errorType = errorType;
    err.status = status;
    return err;
  }

  /**
   * Paginates through all worklogs for an issue.
   * Useful when an issue has more than 20 worklogs, which exceeds the search API limit.
   *
   * @param {string} issueIdOrKey
   * @param {object} [options]
   * @param {AbortSignal} [options.signal] - Cancels the requests
   * @returns {Promise<Array<object>>}
   */
  async getAllIssueWorklogs(issueIdOrKey, { signal } = {}) {
    const allWorklogs = [];
    let startAt = 0;
    const maxResults = 100;
    let total = 0;

    do {
      const data = await this.getIssueWorklogs(issueIdOrKey, { startAt, maxResults, signal });
      if (!data || !Array.isArray(data.worklogs) || data.worklogs.length === 0) {
        break;
      }
      allWorklogs.push(...data.worklogs);
      startAt += data.worklogs.length;
      total = Number(data.total) || 0;
    } while (startAt < total);

    return allWorklogs;
  }

  /**
   * Runs a JQL search and collects every matching issue across all result pages.
   * Jira Cloud pages with nextPageToken / isLast; Data Center / Server with startAt / total.
   *
   * @param {string} jql
   * @param {string[]} fields
   * @param {AbortSignal} [signal] - Cancels the requests
   * @returns {Promise<Array<object>>}
   */
  async #searchAllIssues(jql, fields, signal) {
    const isCloud = this.deploymentType === 'cloud';
    const issues = [];
    let startAt = 0;
    let nextPageToken;
    const maxResults = 50;
    let hasMore = false;

    do {
      const searchResult = await this.searchIssues(jql, {
        startAt,
        nextPageToken,
        maxResults,
        fields,
        signal
      });

      if (!searchResult || !Array.isArray(searchResult.issues) || searchResult.issues.length === 0) {
        break;
      }

      issues.push(...searchResult.issues);

      if (isCloud) {
        const previousToken = nextPageToken;
        nextPageToken = searchResult.nextPageToken;
        hasMore = Boolean(nextPageToken) && searchResult.isLast !== true && nextPageToken !== previousToken;
      } else {
        startAt += searchResult.issues.length;
        hasMore = startAt < (Number(searchResult.total) || 0);
      }
    } while (hasMore);

    return issues;
  }

  /**
   * Lists the Jira fields that can be additional assignment fields: searchable single-user custom
   * fields (see src/jira/assignmentFields.js). `GET /field` (v3 on Cloud, with the v2 fallback;
   * v2 on Data Center / Server) returns every field the user can see, in one response.
   *
   * @param {object} [options]
   * @param {AbortSignal} [options.signal] - Cancels the request
   * @returns {Promise<Array<{ id: string, name: string }>>} Sorted by name. Rejects with a
   *   user-facing Error (with `status` for HTTP errors) when the fields can't be read; a failure is
   *   never reported as an empty list
   */
  async getUserPickerFields({ signal } = {}) {
    try {
      return parseUserPickerFields(await this.#getFields(signal));
    } catch (err) {
      throw this.#toUserFacingError(err);
    }
  }

  /**
   * Lists the custom single-select and radio-button fields custom views can filter on (see
   * src/jira/customViews.js), from the same `GET /field` request as getUserPickerFields().
   *
   * @param {object} [options]
   * @param {AbortSignal} [options.signal] - Cancels the request
   * @returns {Promise<Array<{ id: string, name: string, kind: 'option', type: 'select' | 'radio' }>>} Sorted
   *   by name. Rejects with a user-facing Error (with `status` for HTTP errors) when the fields can't
   *   be read; a failure is never reported as an empty list
   */
  async getSingleSelectFields({ signal } = {}) {
    try {
      return parseSingleSelectFields(await this.#getFields(signal));
    } catch (err) {
      throw this.#toUserFacingError(err);
    }
  }

  /**
   * Lists the custom fields custom views can use, from one `GET /field` request: the single-select
   * and radio-button fields (getSingleSelectFields()), and the single-user fields that can be
   * compared with Me (the same as getUserPickerFields(): user pickers JQL can search). Also finds out
   * how the site relates issues to epics, for the Epic field (parseEpicSupport()):
   * - Jira Cloud: the `parent` field, and the epic issue types from `GET /issuetype` (hierarchy level 1).
   * - Jira Data Center / Server: Jira Software's Epic Link field, by its type in the same `GET /field`;
   *   its epic issue type from Jira Software itself: Epic Link's JQL suggestions list epics (`GET
   *   /jql/autocompletedata/suggestions`), and the first one's issue type is read (`GET /issue/{key}`).
   *
   * @param {object} [options]
   * @param {AbortSignal} [options.signal] - Cancels the requests
   * @returns {Promise<{ singleSelect: Array<{ id: string, name: string, kind: 'option', type: string }>,
   *   userPickers: Array<{ id: string, name: string }>, epic: { field: string, issueTypeIds: string[] } | null }>}
   *   Each list sorted by name; `epic` null when the site has no epics to search by. Rejects with a
   *   user-facing Error (with `status` for HTTP errors) when the fields can't be read
   */
  async getCustomViewFields({ signal } = {}) {
    try {
      const data = await this.#getFields(signal);
      return {
        singleSelect: parseSingleSelectFields(data),
        userPickers: parseUserPickerFields(data),
        epic: await this.#getEpicSupport(data, signal)
      };
    } catch (err) {
      throw this.#toUserFacingError(err);
    }
  }

  /**
   * How the site relates issues to epics (see getCustomViewFields()), from its `GET /field` answer.
   * @param {Array<object>} fields
   * @param {AbortSignal} [signal]
   * @returns {Promise<{ field: string, issueTypeIds: string[] } | null>}
   */
  async #getEpicSupport(fields, signal) {
    const deploymentType = this.deploymentType;
    if (deploymentType === 'cloud') {
      if (!Array.isArray(fields) || !fields.some((field) => field?.id === 'parent')) return null;
      return parseEpicSupport(fields, { deploymentType, issueTypes: await this.#getJson(this.#apiPath('issuetype'), signal) });
    }
    const epicLink = epicLinkFieldId(fields);
    if (!epicLink) return null;
    return parseEpicSupport(fields, { deploymentType, epicIssueTypeIds: await this.#getEpicIssueTypeIds(epicLink, signal) });
  }

  /**
   * Data Center / Server: the epic issue type, as Jira Software has it. Epic Link's JQL suggestions
   * list epics only (no administrator access needed), and the first one's issue type is read. None
   * when the user can see no epic.
   * @param {string} epicLinkId - `customfield_<number>`
   * @param {AbortSignal} [signal]
   * @returns {Promise<string[]>}
   */
  async #getEpicIssueTypeIds(epicLinkId, signal) {
    const number = /^customfield_(\d+)$/.exec(epicLinkId)[1];
    const params = new URLSearchParams({ fieldName: `cf[${number}]`, fieldValue: '' });
    const [epic] = parseFieldSuggestions(await this.#getJson(this.#apiPath(`jql/autocompletedata/suggestions?${params}`), signal));
    if (!epic) return [];
    const issue = await this.#getIssueIfVisible(epic.id, ['issuetype'], signal);
    const typeId = issue?.fields?.issuetype?.id;
    return typeId ? [String(typeId)] : [];
  }

  /**
   * Finds the epics to choose for a custom view's Epic condition: one search (searchEpicsJql()) among
   * the site's epic issue types, for the first EPIC_SUGGESTION_LIMIT that match what's typed (by key
   * or summary), or the most recently updated with nothing typed. Jira's permissions decide what it
   * returns. Only the key and summary are read.
   *
   * @param {string} query - As typed
   * @param {object} options
   * @param {string[]} options.issueTypeIds - From getCustomViewFields()'s `epic`
   * @param {AbortSignal} [options.signal]
   * @returns {Promise<Array<{ id: string, label: string }>>} Each epic's issue ID and "KEY - Summary".
   *   Rejects with a user-facing Error (with `status` for HTTP errors) when Jira can't be searched
   */
  async searchEpics(query, { issueTypeIds = [], signal } = {}) {
    const jql = searchEpicsJql(query, issueTypeIds);
    if (!jql) return [];
    try {
      // Data Center / Server: a typed key that doesn't exist is a warning, not a failed search.
      const result = await this.searchIssues(jql, { maxResults: EPIC_SUGGESTION_LIMIT, fields: ['summary'], signal, validateQuery: 'warn' });
      return toEpicValues(result?.issues);
    } catch (err) {
      throw this.#toUserFacingError(err);
    }
  }

  /**
   * Lists the statuses custom views can filter on: every status Jira lists for the user (`GET
   * /status`; v3 on Cloud, with the v2 fallback; v2 on Data Center / Server), no administrator
   * access needed.
   *
   * @param {object} [options]
   * @param {AbortSignal} [options.signal]
   * @returns {Promise<Array<{ id: string, label: string }>>} Sorted by name. Rejects with a user-facing
   *   Error when they can't be read
   */
  async getStatuses({ signal } = {}) {
    try {
      return parseNamedValues(await this.#getJson(this.#apiPath('status'), signal));
    } catch (err) {
      throw this.#toUserFacingError(err);
    }
  }

  /**
   * Lists the priorities custom views can filter on, no administrator access needed. Jira Cloud's
   * `GET /priority/search` (paged), or, where that doesn't exist (Data Center / Server), `GET /priority`.
   *
   * @param {object} [options]
   * @param {AbortSignal} [options.signal]
   * @returns {Promise<Array<{ id: string, label: string }>>} Sorted by name. Rejects with a user-facing
   *   Error when they can't be read
   */
  async getPriorities({ signal } = {}) {
    try {
      if (this.deploymentType === 'cloud') {
        try {
          const values = [];
          for (let startAt = 0, page = 0; page < 20; page++) {
            const data = await this.#getJson(this.#apiPath(`priority/search?startAt=${startAt}&maxResults=100`), signal);
            const list = Array.isArray(data?.values) ? data.values : [];
            values.push(...list);
            startAt += list.length;
            if (data?.isLast !== false || list.length === 0) break;
          }
          return parseNamedValues(values);
        } catch (err) {
          if (err.status !== 404) throw err;
        }
      }
      return parseNamedValues(await this.#getJson(this.#apiPath('priority'), signal));
    } catch (err) {
      throw this.#toUserFacingError(err);
    }
  }

  /**
   * Suggests values for a custom single-select or radio-button field, as Jira's JQL search box does
   * (`GET /jql/autocompletedata/suggestions`; v3 on Cloud, with the v2 fallback; v2 on Data Center /
   * Server). Every user can ask, with no administrator access: it covers all the field's options,
   * those whose name starts with `query`, a few at a time (Jira decides how many).
   *
   * @param {string} fieldId - `customfield_<number>`
   * @param {string} [query] - The start of the names wanted; all by default
   * @param {object} [options]
   * @param {AbortSignal} [options.signal]
   * @returns {Promise<Array<{ id: string, label: string }>>} Each option's name, as both `id` and
   *   `label` (see src/jira/customViews.js). Rejects with a user-facing Error when Jira can't be asked
   */
  async getFieldValueSuggestions(fieldId, query = '', { signal } = {}) {
    const number = /^customfield_(\d+)$/.exec(String(fieldId))?.[1];
    if (!number) throw new Error('Values can only be suggested for custom fields.');
    const params = new URLSearchParams({ fieldName: `cf[${number}]`, fieldValue: String(query) });
    try {
      return parseFieldSuggestions(await this.#getJson(this.#apiPath(`jql/autocompletedata/suggestions?${params}`), signal));
    } catch (err) {
      throw this.#toUserFacingError(err);
    }
  }

  /**
   * Runs a custom view's own Jira search (its JQL from buildCustomViewJql()): one request for the
   * first CUSTOM_VIEW_RESULT_LIMIT issues in the JQL's order, and no other page. Each issue only has
   * what a row shows (key, summary, and status): no person is ever read.
   *
   * @param {string} jql
   * @param {object} [options]
   * @param {AbortSignal} [options.signal] - Cancels the request
   * @returns {Promise<{ issues: Array<{ issueId: string, issueKey: string, issueSummary: string, issueStatus: object | null }>,
   *   total: number | null, hasMore: boolean }>} The issues, each once, in Jira's order; `total`, how many
   *   match, where Jira says (Data Center / Server; Cloud's search doesn't); `hasMore` when more match
   *   than were returned. Rejects with a user-facing Error (with `status` for HTTP errors) when Jira
   *   can't be searched
   */
  async searchCustomViewIssues(jql, { signal } = {}) {
    try {
      const result = await this.searchIssues(jql, { maxResults: CUSTOM_VIEW_RESULT_LIMIT, fields: ['summary', 'status'], signal });
      const issues = [];
      const seen = new Set();
      for (const issue of Array.isArray(result?.issues) ? result.issues : []) {
        const issueKey = String(issue?.key ?? '');
        const id = String(issue?.id ?? issueKey);
        if (!issueKey || seen.has(id)) continue;
        seen.add(id);
        issues.push({
          issueId: String(issue.id ?? ''),
          issueKey,
          issueSummary: issue.fields?.summary || '',
          issueStatus: toIssueStatus(issue.fields?.status)
        });
      }
      const total = typeof result?.total === 'number' ? result.total : null;
      // Data Center / Server counts the matches; Cloud only says whether there's another page.
      const hasMore = total !== null ? total > issues.length : result?.isLast === false || Boolean(result?.nextPageToken);
      return { issues, total, hasMore };
    } catch (err) {
      throw this.#toUserFacingError(err);
    }
  }

  /**
   * Every field the user can see: `GET /field` (v3 on Cloud, with the v2 fallback; v2 on Data
   * Center / Server), in one response.
   * @param {AbortSignal} [signal]
   * @returns {Promise<unknown>}
   */
  async #getFields(signal) {
    return this.#getJson(this.#apiPath('field'), signal);
  }

  /**
   * A GET request's JSON, retrying a v3 path on v2 when it's not found. HTTP errors reject with
   * `status`.
   * @param {string} path
   * @param {AbortSignal} [signal]
   * @returns {Promise<unknown>}
   */
  async #getJson(path, signal) {
    const { response, path: used } = await this.#requestWithV2Fallback(path, { signal });
    if (!response.ok) {
      const err = await this.#handleHttpError(response, new Date().toISOString());
      const error = new Error(err.error || `Jira request failed with status ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return this.#parseJson(response, used);
  }

  /**
   * Retrieves the issues assigned to the authenticated user that are in progress (status
   * category "In Progress"), and the issues the user logged work on between two instants (a
   * worklog that started then), whoever they're assigned to and whatever their status. One
   * paginated search finds both. Only the user's own worklogs count, for every issue, so an
   * in-progress issue with the user's work logged in the range has both flags.
   *
   * Additional assignment fields count as assigned too: an issue in progress whose Assignee or any
   * of those fields is the user. An issue matching several of them is still listed once.
   *
   * Without `includeLogged` (Show Recently Logged Issues turned off), only the assigned issues are
   * searched, and no worklogs are read.
   *
   * @param {Date | string} startDate - Start of the range, included (e.g. Monday 00:00, or 14 days ago)
   * @param {Date | string} endDate - End of the range, included (e.g. Sunday 23:59:59.999, or now)
   * @param {object} [options]
   * @param {AbortSignal} [options.signal] - Cancels the requests; the promise then rejects with an AbortError
   * @param {Array<{ id: string }>} [options.assignmentFields] - Additional assignment fields (custom
   *   field IDs, from normalizeAssignmentFields()); none by default
   * @param {boolean} [options.includeLogged=true] - Also list the issues the user logged work on in the range
   * @returns {Promise<Array<{ issueId: string, issueKey: string, issueSummary: string, issueStatus: object | null,
   *   inProgress: boolean, loggedInRange: boolean }>>} Each issue once (by issue ID), with at least one
   *   flag: in-progress issues first, then the others, each group most recently updated first.
   *   Rejects with a user-facing Error (with `status` for HTTP errors) when Jira can't be searched
   */
  async getActiveIssues(startDate, endDate, { signal, assignmentFields = [], includeLogged = true } = {}) {
    const range = this.#worklogSearchRange(startDate, endDate);
    const fieldIds = assignmentFields.map((field) => field.id);
    try {
      const [currentUser, issues] = await Promise.all([
        this.getCurrentUser(),
        this.#searchAllIssues(
          buildActiveIssuesJql(range.jqlStartDate, range.jqlEndDate, fieldIds, { includeLogged }),
          ['summary', 'status', 'assignee', ...fieldIds, ...(includeLogged ? ['worklog'] : [])], signal)
      ]);

      // A page boundary can move while paging, so an issue may come back twice: keep it once.
      const seen = new Set();
      const inProgress = [];
      const loggedOnly = [];
      for (const issue of issues) {
        const issueKey = String(issue.key ?? '');
        const id = String(issue.id ?? issueKey);
        if (!issueKey || seen.has(id)) continue;
        seen.add(id);

        const issueStatus = toIssueStatus(issue.fields?.status);
        const active = {
          issueId: String(issue.id ?? ''),
          issueKey,
          issueSummary: issue.fields?.summary || '',
          issueStatus,
          // Only while it's the user's: an issue found through the user's worklogs may be in
          // progress for someone else. Without the field, the search's assignee clause decides.
          inProgress: isInProgress(issueStatus) &&
            (issue.fields?.assignee === undefined || isSameUser(issue.fields.assignee, currentUser) ||
              fieldIds.some((fieldId) => isSameUser(issue.fields?.[fieldId], currentUser))),
          // Found through the buffered worklog dates, or in progress: either way, only the user's
          // worklog in the range itself counts. Not checked at all when it doesn't count.
          loggedInRange: includeLogged && await this.#hasWorklogInRange(issue, range, currentUser, signal)
        };
        if (active.inProgress) inProgress.push(active);
        else if (active.loggedInRange) loggedOnly.push(active);
      }
      return [...inProgress, ...loggedOnly];
    } catch (err) {
      throw this.#toUserFacingError(err);
    }
  }

  /**
   * Returns the local date keys of a range of days and the dates to search worklogs by. The search
   * adds a day before and after the range, so worklogs near midnight in the user's time zone aren't
   * missed when Jira's server is in another one; worklogs are then filtered by their local date.
   *
   * @param {Date | string} startDate
   * @param {Date | string} endDate
   * @returns {{ start: Date, end: Date, startKey: string, endKey: string, jqlStartDate: string, jqlEndDate: string }}
   */
  #worklogSearchRange(startDate, endDate) {
    const start = new Date(startDate);
    const end = new Date(endDate);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      throw new Error('Valid startDate and endDate are required.');
    }

    const bufferStart = new Date(start);
    bufferStart.setDate(bufferStart.getDate() - 1);
    const bufferEnd = new Date(end);
    bufferEnd.setDate(bufferEnd.getDate() + 1);

    return {
      start,
      end,
      startKey: getLocalDateKey(start),
      endKey: getLocalDateKey(end),
      jqlStartDate: getLocalDateKey(bufferStart),
      jqlEndDate: getLocalDateKey(bufferEnd)
    };
  }

  /**
   * Checks whether any of an issue's worklogs by the user starts in the range (both ends
   * included). The worklogs the search included are checked first; the issue's full list is
   * fetched only when those don't settle it (none in the range, and the issue has more).
   *
   * @param {object} issue - From a search with the `worklog` field
   * @param {{ start: Date, end: Date }} range - From #worklogSearchRange()
   * @param {object} user - From getCurrentUser()
   * @param {AbortSignal} [signal]
   * @returns {Promise<boolean>}
   */
  async #hasWorklogInRange(issue, range, user, signal) {
    const inRange = (worklogs) =>
      hasWorklogBetween(worklogs.filter((wl) => isWorklogByUser(wl, user)), range.start, range.end);
    const included = issue.fields?.worklog?.worklogs;
    if (Array.isArray(included) && inRange(included)) return true;
    return inRange(await this.#issueWorklogs(issue, signal));
  }

  /**
   * Returns all of an issue's worklogs. The search embeds up to 20; the full list is fetched only
   * when the issue has more, or when the search didn't include them.
   *
   * @param {object} issue - From a search with the `worklog` field
   * @param {AbortSignal} [signal]
   * @returns {Promise<Array<object>>}
   */
  async #issueWorklogs(issue, signal) {
    const worklogField = issue.fields?.worklog;
    if (worklogField && Array.isArray(worklogField.worklogs) && !(worklogField.total > worklogField.worklogs.length)) {
      return worklogField.worklogs;
    }
    return this.getAllIssueWorklogs(issue.key, { signal });
  }

  /**
   * The worklogs of an issue that can include every one created since an instant. The search's
   * embedded worklogs when they're all of them. Otherwise, on Jira Cloud, whose issue worklogs are
   * ordered by when they were created, the pages are read from the newest back, stopping at the
   * first page that reaches before the instant: an issue with years of worklogs costs one request
   * or two, not its whole history. Data Center / Server doesn't promise that order, so its full
   * list is read (#issueWorklogs()), as for the week.
   *
   * @param {object} issue - From a search with the `worklog` field
   * @param {number} sinceTime - Epoch milliseconds
   * @param {AbortSignal} [signal]
   * @returns {Promise<Array<object>>} Possibly some older worklogs too; never fewer than needed
   */
  async #worklogsCreatedSince(issue, sinceTime, signal) {
    const field = issue.fields?.worklog;
    const total = Number(field?.total);
    const embeddedAll = Array.isArray(field?.worklogs) && !(total > field.worklogs.length);
    if (embeddedAll || this.deploymentType !== 'cloud' || !Number.isFinite(total) || total <= 0) {
      return this.#issueWorklogs(issue, signal);
    }

    const pageSize = 100;
    const worklogs = [];
    for (let end = total; end > 0;) {
      const startAt = Math.max(0, end - pageSize);
      const page = (await this.getIssueWorklogs(issue.key, { startAt, maxResults: end - startAt, signal }))?.worklogs;
      if (!Array.isArray(page) || page.length === 0) break;
      worklogs.push(...page);
      // The pages before this one are older still.
      if (page.some((wl) => Date.parse(wl.created) < sinceTime)) break;
      end = startAt;
    }
    return worklogs;
  }

  /**
   * Gives timeouts and network failures a user-facing message and an `errorType` code. HTTP
   * errors (with `status`) and cancellations are returned unchanged.
   *
   * @param {Error} err
   * @returns {Error}
   */
  #toUserFacingError(err) {
    if (err.name === 'AbortError' || err.status) return err;
    const { error, errorType } = this.#handleException(err, '');
    const wrapped = new Error(error);
    wrapped.errorType = errorType;
    return wrapped;
  }

  /**
   * Retrieves Jira worklogs for the authenticated user across a date range.
   *
   * Guarantees:
   * - Uses supported Jira REST API endpoints (`/search/jql` on Cloud, `/search` on Data Center / Server,
   *   and `/issue/{key}/worklog`).
   * - Automatically resolves and caches current user identity.
   * - Handles pagination for large result sets.
   * - Avoids truncation on issues with >20 worklogs by fetching full issue worklogs.
   * - Groups by local timezone dates and avoids double-counting with ID deduplication.
   *
   * @param {Date | string} startDate - Inclusive start date of range (e.g. Monday)
   * @param {Date | string} endDate - Inclusive end date of range (e.g. Sunday)
   * @returns {Promise<{
   *   worklogs: Array<object>,
   *   user: object,
   *   startDateKey: string,
   *   endDateKey: string
   * }>}
   */
  async getWorklogsForDateRange(startDate, endDate) {
    // 1. Local date keys (YYYY-MM-DD), and the dates to search by: a day before and after the
    // range, so worklogs near midnight aren't lost to time zone differences. Strict local time
    // zone filtering is then performed client-side.
    const { startKey, endKey, jqlStartDate, jqlEndDate } = this.#worklogSearchRange(startDate, endDate);

    // 2. Resolve current user identity
    const currentUser = await this.getCurrentUser();

    const jql = `worklogAuthor = currentUser() AND worklogDate >= "${jqlStartDate}" AND worklogDate <= "${jqlEndDate}" order by updated desc`;

    // 3. Paginate through all matching issues
    const issues = await this.#searchAllIssues(jql, ['summary', 'status', 'worklog']);

    // 4. Extract and filter worklogs
    const collectedWorklogs = [];
    const seenWorklogIds = new Set();

    for (const issue of issues) {
      const issueKey = issue.key;
      const issueSummary = issue.fields?.summary || 'No summary available';
      const issueId = issue.id;
      const issueStatus = toIssueStatus(issue.fields?.status);

      // Jira search API embeds up to 20 worklogs; issues with more have their full list fetched.
      const rawWorklogs = await this.#issueWorklogs(issue);

      for (const wl of rawWorklogs) {
        const wlId = wl.id ? String(wl.id) : null;
        if (wlId && seenWorklogIds.has(wlId)) {
          continue; // Avoid double-counting
        }

        // Verify author matches current user
        if (!isWorklogByUser(wl, currentUser)) {
          continue;
        }

        if (!wl.started) continue;
        const wlStartDate = new Date(wl.started);
        if (isNaN(wlStartDate.getTime())) continue;

        // Verify local date falls inside the requested week range
        const localDateKey = getLocalDateKey(wlStartDate);
        if (localDateKey >= startKey && localDateKey <= endKey) {
          if (wlId) {
            seenWorklogIds.add(wlId);
          }

          collectedWorklogs.push({
            id: wlId || `wl-${Math.random()}`,
            issueId,
            issueKey,
            issueSummary,
            issueStatus,
            comment: wl.comment,
            started: wl.started,
            timeSpentSeconds: Number(wl.timeSpentSeconds) || 0,
            timeSpent: wl.timeSpent || '',
            author: wl.author,
            // As Jira sent them: whether and when the worklog was edited (isWorklogEdited()).
            created: wl.created,
            updated: wl.updated,
            updateAuthor: wl.updateAuthor
          });
        }
      }
    }

    return {
      worklogs: collectedWorklogs,
      user: currentUser,
      startDateKey: startKey,
      endDateKey: endKey
    };
  }

  /**
   * Retrieves the worklogs the authenticated user submitted since an instant (each worklog's
   * `created` time), whatever day their work was logged against, however they were submitted: in
   * Jira, through this extension, or through another tool. Jira is the only source.
   *
   * One paginated search (buildWorklogHistoryJql(), a day before `since` for Jira's time zone)
   * finds the issues that can hold one; the search embeds up to 20 of each issue's worklogs, and an
   * issue with more has them read by #worklogsCreatedSince(), only as far back as the period needs
   * where Jira allows it. Only the user's own worklogs created at or after `since` are kept, each once. Issues the user can't
   * browse aren't found, as Jira's permissions decide.
   *
   * @param {Date | string | number} since - The period's start (historySince())
   * @param {object} [options]
   * @param {AbortSignal} [options.signal] - Cancels the requests; the promise then rejects with an AbortError
   * @returns {Promise<Array<{ id: string, issueId: string, issueKey: string, issueSummary: string,
   *   issueStatus: object | null, started: string, created: string, updated: string,
   *   timeSpentSeconds: number, timeSpent: string, comment: unknown, author: object | undefined }>>}
   *   Newest submission first. Rejects with a user-facing Error (with `status` for HTTP errors)
   *   when Jira can't be searched
   */
  async getSubmittedWorklogs(since, { signal } = {}) {
    const sinceTime = new Date(since).getTime();
    if (isNaN(sinceTime)) throw new Error('A valid start of the period is required.');
    const searchFrom = new Date(sinceTime);
    searchFrom.setDate(searchFrom.getDate() - 1);

    try {
      const [currentUser, issues] = await Promise.all([
        this.getCurrentUser(),
        this.#searchAllIssues(buildWorklogHistoryJql(getLocalDateKey(searchFrom)), ['summary', 'status', 'worklog'], signal)
      ]);

      // A page boundary can move while paging, so an issue may come back twice: read it once.
      const seenIssues = new Set();
      const seenWorklogs = new Set();
      const worklogs = [];
      for (const issue of issues) {
        const issueKey = String(issue.key ?? '');
        const issueId = String(issue.id ?? '');
        if (!issueKey || seenIssues.has(issueId || issueKey)) continue;
        seenIssues.add(issueId || issueKey);
        const issueSummary = issue.fields?.summary || '';
        const issueStatus = toIssueStatus(issue.fields?.status);

        for (const wl of await this.#worklogsCreatedSince(issue, sinceTime, signal)) {
          const id = wl?.id ? String(wl.id) : '';
          if (!id || seenWorklogs.has(id) || !isWorklogByUser(wl, currentUser)) continue;
          const created = Date.parse(wl.created);
          if (isNaN(created) || created < sinceTime || !wl.started) continue;
          seenWorklogs.add(id);
          worklogs.push({
            id,
            issueId,
            issueKey,
            issueSummary,
            issueStatus,
            started: wl.started,
            created: wl.created,
            updated: wl.updated || wl.created,
            timeSpentSeconds: Number(wl.timeSpentSeconds) || 0,
            timeSpent: wl.timeSpent || '',
            comment: wl.comment,
            author: wl.author
          });
        }
      }

      // Newest submission first; worklogs submitted in the same millisecond, newest ID first.
      return worklogs.sort((a, b) => Date.parse(b.created) - Date.parse(a.created) ||
        (Number(b.id) || 0) - (Number(a.id) || 0));
    } catch (err) {
      throw this.#toUserFacingError(err);
    }
  }
}
