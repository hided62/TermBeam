const { test, expect } = require('@playwright/test');
const { setupSharedServer, getBaseURL } = require('./e2e-helpers');

const state = setupSharedServer(test);
const selection = 'Codex selection 한글';

async function openTerminal(page, rejectFirstWrite = false) {
  await page.addInitScript((reject) => {
    window.clipboardWrites = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(value) {
          if (reject) {
            reject = false;
            throw new DOMException('Clipboard write requires activation', 'NotAllowedError');
          }
          window.clipboardWrites.push(value);
        },
      },
    });
  }, rejectFirstWrite);

  const payload = Buffer.from(selection).toString('base64');
  const sessionId = state.inst.sessions.create({
    name: 'Clipboard test',
    shell: process.execPath,
    cwd: state.configDir,
    args: [
      '-e',
      [
        'process.stdin.setRawMode(true);',
        "process.stdin.on('data', data => {",
        "  const text = data.toString() === 'r' ? '?' : " + JSON.stringify(payload) + ';',
        "  process.stdout.write('\\x1b]52;c;');",
        "  setTimeout(() => process.stdout.write(text + '\\x07\\nAfter clipboard request\\n'), 25);",
        '});',
      ].join('\n'),
    ],
  });
  await page.goto(getBaseURL(state) + '/terminal?session=' + sessionId);
  await page.bringToFront();
  await expect.poll(() => state.inst.sessions.get(sessionId).clients.size).toBe(1);
  return page.locator('[data-testid="terminal-pane"][data-visible="true"]');
}

test('copies live OSC 52 text and ignores reads and replay', async ({ page }) => {
  const pane = await openTerminal(page);
  const input = pane.locator('.xterm-helper-textarea');
  const rows = pane.locator('.xterm-rows');
  await input.press('r');
  await expect(rows).toContainText('After clipboard request');
  expect(await page.evaluate(() => window.clipboardWrites)).toEqual([]);

  await input.press('w');
  await expect.poll(() => page.evaluate(() => window.clipboardWrites)).toEqual([selection]);

  await page.reload();
  await expect(rows).toContainText('After clipboard request');
  expect(await page.evaluate(() => window.clipboardWrites)).toEqual([]);
});

test('offers a Copy button when automatic clipboard writes are blocked', async ({ page }) => {
  const pane = await openTerminal(page, true);
  await pane.locator('.xterm-helper-textarea').press('w');
  const offer = page.getByRole('listitem').filter({ hasText: 'Terminal text ready to copy' });
  await offer.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.clipboardWrites)).toEqual([selection]);
});
