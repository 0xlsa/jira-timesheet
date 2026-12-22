import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installFakeDocument } from './support/fakeDom.js';
import { createTestArea, createMutex } from './support/testStorage.js';
import { h } from '../src/ui/dom.js';
import { createConnectionMenu, renderConnectionMenuItems } from '../src/ui/connectionMenu.js';
import { createConnectionsStore, activeConnection, CONNECTIONS_KEY } from '../src/settings/connections.js';
import { createSettingsStore } from '../src/settings/settingsStore.js';

const ACME = { deploymentType: 'cloud', baseUrl: 'https://acme.atlassian.net', email: 'dev@acme.example', token: 'acme-token' };
const BETA = { deploymentType: 'cloud', baseUrl: 'https://beta.atlassian.net', email: 'dev@beta.example', token: 'beta-token' };
const DC = { deploymentType: 'server', baseUrl: 'https://jira.acme.example', token: 'dc-pat' };

const OPTIONS_JS = readFileSync(new URL('../options.js', import.meta.url), 'utf8');
const OPTIONS_HTML = readFileSync(new URL('../options.html', import.meta.url), 'utf8');
/** A function's body in options.js, from its declaration to its closing brace. */
const fn = (name) => {
  const start = OPTIONS_JS.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} in options.js`);
  return OPTIONS_JS.slice(start, OPTIONS_JS.indexOf('\n}\n', start));
};

/** The account name the page shows: its Jira display name once seen, else its email. */
const accountName = (connection) => ({ 'https://jira.acme.example': 'Dana Ops' })[connection.baseUrl] ||
  connection.email || 'Jira account';

/**
 * A tab's page: the Jira Account card and the menu, wired as options.js wires them: choosing a
 * connection activates it in the connections store (switchConnection()), and the menu follows the
 * saved connections (applyActiveConnection()).
 */
async function setup({ area = createTestArea(), lock = createMutex(), seed = [ACME, DC, BETA] } = {}) {
  let ids = 0;
  const store = createConnectionsStore(area, { lock, newId: () => `c${++ids}` });
  for (const connection of seed) await store.save(connection);
  let registry = await store.load();
  const body = h('body');
  const card = h('div', { id: 'userInstanceCard', role: 'button', tabindex: '0', 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
    h('span', { id: 'userInstanceHost' }));
  const outside = h('button', { class: 'outside' });
  body.append(card, outside);
  const switched = [];
  let managed = 0;
  const showCard = () => { card.querySelector('#userInstanceHost').textContent = new URL(activeConnection(registry).baseUrl).host; };
  showCard();
  const menu = createConnectionMenu({
    container: body,
    anchor: card,
    getRegistry: () => registry,
    accountName,
    onSwitch: async (id) => {
      switched.push(id);
      registry = await store.activate(id);
      showCard();
      menu.sync();
    },
    onManage: () => { managed += 1; }
  });
  const el = body.querySelector('#connectionMenu');
  const items = () => el.querySelectorAll('.connection-menu-item');
  const idOf = (baseUrl) => registry.connections.find((c) => c.baseUrl === baseUrl).id;
  return {
    area, lock, store, body, card, outside, menu, el, items, idOf, switched,
    managed: () => managed,
    host: () => card.querySelector('#userInstanceHost').textContent,
    registry: () => registry,
    reload: async () => { registry = await store.load(); showCard(); menu.sync(); }
  };
}

describe('Connection menu - the Jira Account card', () => {
  let restoreDocument;
  before(() => { restoreDocument = installFakeDocument(); });
  after(() => restoreDocument());

  it('lists every saved connection, with its account, host, and edition, then Manage connections (1)', async () => {
    const { card, el, items } = await setup();
    assert.ok(el.classList.contains('hidden'), 'closed until the card is clicked');
    card.click();
    assert.equal(el.getAttribute('role'), 'menu');
    assert.equal(card.getAttribute('aria-expanded'), 'true');
    const rows = items().map((item) => ({
      name: item.querySelector('.connection-menu-name')?.textContent,
      host: item.querySelector('.connection-menu-host')?.textContent,
      edition: item.querySelector('.stat-badge')?.textContent,
      text: item.textContent
    }));
    assert.deepEqual(rows.slice(0, 3).map(({ text, ...rest }) => rest), [
      { name: 'dev@acme.example', host: 'acme.atlassian.net', edition: 'Cloud' },
      { name: 'Dana Ops', host: 'jira.acme.example', edition: 'Data Center' },
      { name: 'dev@beta.example', host: 'beta.atlassian.net', edition: 'Cloud' }
    ]);
    assert.equal(rows.length, 4);
    assert.equal(rows[3].text, 'Manage connections', 'last, after a separator');
    assert.ok(el.querySelector('[role="separator"]'));
    assert.equal(el.querySelector('[data-action="add"]'), null, 'no Add connection: that belongs in Settings');
  });

  it('checks the connection in use, and only that one (2)', async () => {
    const { card, el, registry } = await setup();
    card.click();
    const radios = el.querySelectorAll('[role="menuitemradio"]');
    assert.deepEqual(radios.map((r) => r.getAttribute('aria-checked')), ['false', 'false', 'true'], 'the last saved is in use');
    const active = el.querySelector('.connection-menu-item.is-active');
    assert.equal(active.dataset.connectionId, registry().activeId);
    assert.ok(active.querySelector('.connection-menu-check'), 'its checkmark');
    assert.ok(document.activeElement === active, 'focus starts on the connection in use');
  });

  it('switching: choosing another connection activates it through the store, closes, and the card follows (3, 4)', async () => {
    const { card, el, idOf, switched, store, area, host } = await setup();
    assert.equal(host(), 'beta.atlassian.net');
    card.click();
    const dcItem = el.querySelector(`[data-connection-id="${idOf(DC.baseUrl)}"]`);
    dcItem.click();
    assert.ok(el.classList.contains('hidden'), 'closed');
    assert.equal(card.getAttribute('aria-expanded'), 'false');
    assert.ok(document.activeElement === card, 'focus back on the card');
    assert.deepEqual(switched, [idOf(DC.baseUrl)]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal((await store.load()).activeId, idOf(DC.baseUrl));
    assert.equal(host(), 'jira.acme.example', 'the card shows the connection in use');
    // The keys every reader uses follow too: the settings store sees Data Center.
    const settings = await createSettingsStore(area).load();
    assert.equal(settings.deploymentType, 'server');
    assert.equal(settings.jiraBaseUrl, DC.baseUrl);
    card.click();
    assert.equal(el.querySelector('.is-active').dataset.connectionId, idOf(DC.baseUrl), 'checked when opened again');
  });

  it('Manage connections closes the menu and asks for Settings (5)', async () => {
    const { card, el, managed, switched } = await setup();
    card.click();
    el.querySelector('[data-action="manage"]').click();
    assert.equal(managed(), 1);
    assert.deepEqual(switched, []);
    assert.ok(el.classList.contains('hidden'));
    assert.ok(document.activeElement === card, 'Settings returns focus to the card when it closes');
  });

  it('closes on a click outside it (not on the card itself until it toggles), and on Escape alone (6)', async () => {
    const { card, outside, el, menu } = await setup();
    card.click();
    card.dispatchEvent({ type: 'pointerdown' });
    assert.equal(menu.isOpen(), true, 'pressing on the card leaves it to the click');
    el.querySelector('.connection-menu-item').dispatchEvent({ type: 'pointerdown' });
    assert.equal(menu.isOpen(), true, 'inside the menu');
    outside.dispatchEvent({ type: 'pointerdown' });
    assert.equal(menu.isOpen(), false);
    assert.ok(el.classList.contains('hidden'));

    card.click();
    card.click();
    assert.equal(menu.isOpen(), false, 'a second click on the card closes it');

    const seen = [];
    const onDocument = (event) => seen.push(event.key);
    document.addEventListener('keydown', onDocument);
    card.click();
    el.querySelector('.connection-menu-item').dispatchEvent({ type: 'keydown', key: 'Escape' });
    document.removeEventListener('keydown', onDocument);
    assert.equal(menu.isOpen(), false);
    assert.ok(document.activeElement === card);
    assert.deepEqual(seen, [], "Escape closes only the menu, not a drawer behind it");
  });

  it('works from the keyboard: Enter, Space, or ↓ open it on the connection in use, ↑ on the last item, arrows move (6)', async () => {
    const { card, el, menu, items } = await setup();
    for (const key of ['Enter', ' ', 'ArrowDown']) {
      const event = { type: 'keydown', key };
      assert.equal(card.dispatchEvent(event), false, `${key} is handled`);
      assert.equal(menu.isOpen(), true);
      assert.ok(document.activeElement === el.querySelector('.is-active'));
      menu.close();
    }
    card.dispatchEvent({ type: 'keydown', key: 'ArrowUp' });
    const list = items();
    assert.ok(document.activeElement === list.at(-1), 'Manage connections');
    list.at(-1).dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
    assert.ok(document.activeElement === list[0], 'wraps');
    list[0].dispatchEvent({ type: 'keydown', key: 'End' });
    assert.ok(document.activeElement === list.at(-1));
    list.at(-1).dispatchEvent({ type: 'keydown', key: 'Home' });
    assert.ok(document.activeElement === list[0]);
    list[0].dispatchEvent({ type: 'keydown', key: 'Tab' });
    assert.equal(menu.isOpen(), false, 'Tab moves on');
    assert.equal(card.dispatchEvent({ type: 'keydown', key: 'x' }), true, 'other keys are left alone');
  });

  it('follows a switch made in another tab, the check moving while it is open (7)', async () => {
    const area = createTestArea();
    const lock = createMutex();
    const one = await setup({ area, lock });
    // The second tab reads the same storage (nothing more to save).
    const two = await setup({ area, lock, seed: [] });
    two.card.click();
    assert.equal(two.el.querySelector('.is-active').dataset.connectionId, one.idOf(BETA.baseUrl));
    one.card.click();
    one.el.querySelector(`[data-connection-id="${one.idOf(ACME.baseUrl)}"]`).click();
    await new Promise((resolve) => setImmediate(resolve));
    // Its storage watcher: applyActiveConnection() refreshes the menu.
    await two.reload();
    assert.equal(two.menu.isOpen(), true, 'still open');
    assert.equal(two.el.querySelector('.is-active').dataset.connectionId, one.idOf(ACME.baseUrl));
    assert.equal(two.host(), 'acme.atlassian.net');
    assert.equal(area.snapshot()[CONNECTIONS_KEY].activeId, one.idOf(ACME.baseUrl));
  });

  it('renders Manage connections alone before any connection is saved', () => {
    const nodes = renderConnectionMenuItems({ registry: { activeId: null, connections: [] }, accountName });
    assert.equal(nodes.length, 1);
    assert.equal(nodes[0].textContent, 'Manage connections');
  });
});

describe('Connection menu - on the page (options.html, options.js)', () => {
  it('the card is the menu button, keeping its badge, avatar, name, and host; no other selector', () => {
    const card = OPTIONS_HTML.slice(OPTIONS_HTML.indexOf('id="userInstanceCard"'), OPTIONS_HTML.indexOf('<!-- Calendar context'));
    for (const attribute of ['role="button"', 'tabindex="0"', 'aria-haspopup="menu"', 'aria-expanded="false"', 'aria-controls="connectionMenu"']) {
      assert.ok(card.includes(attribute), attribute);
    }
    for (const id of ['deploymentBadge', 'userAvatar', 'userName', 'userInstanceHost']) assert.ok(card.includes(`id="${id}"`), id);
    assert.ok(card.includes('stat-card-chevron'));
    assert.ok(!OPTIONS_HTML.includes('connectionSwitcher'), 'the select it replaces is gone');
  });

  it('choosing a connection uses switchConnection(), and Manage connections the Settings drawer, expanded (3, 5)', () => {
    const wiring = OPTIONS_JS.slice(OPTIONS_JS.indexOf('const connectionMenu = createConnectionMenu({'));
    assert.match(wiring.slice(0, 400), /anchor: userInstanceCard,[\s\S]*onSwitch: \(id\) => switchConnection\(id\),\s*onManage: openConnectionSettings/);
    const manage = fn('openConnectionSettings');
    assert.match(manage, /openSettings\(\);/);
    assert.match(manage, /connectionSection\.setExpanded\(true\);/);
  });

  it('the card shows a newly active connection at once, and a late week of the previous one leaves it alone (4)', () => {
    const apply = fn('applyActiveConnection');
    assert.match(apply, /connectionMenu\.sync\(\);/);
    assert.match(apply, /showConnectionOnCard\(active\);/);
    const show = fn('showConnectionOnCard');
    assert.match(show, /userInstanceHost\.textContent = connectionHost\(connection\);/);
    assert.match(show, /deploymentBadge\.textContent = editionLabel\(connection\.deploymentType\);/);
    assert.match(show, /userName\.textContent = accountName\(connection\);/);
    assert.match(OPTIONS_JS, /if \(aggregated\.user && \(!shownConnectionSite \|\| loadedSite === shownConnectionSite\)\) \{/);
  });

  it('switching still goes through the store, and every tab still follows the stored connections (7)', () => {
    const switcher = fn('switchConnection');
    assert.match(switcher, /connections = await connectionsStore\.activate\(id\);\s*\} catch/);
    assert.match(switcher, /applyActiveConnection\(\);/);
    const watcher = OPTIONS_JS.slice(OPTIONS_JS.indexOf('platform.watchStorage((changes) => {\n  if (!(CONNECTIONS_KEY in changes)) return;'));
    assert.match(watcher.slice(0, 400), /connections = next;\s*applyActiveConnection\(\);/);
  });
});
