const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { test, expect } = require('@playwright/test');
const { setupSharedServer, getBaseURL } = require('./e2e-helpers');

const state = setupSharedServer(test);
const label = 'Open linked documentation';
const press = /\x1b\[<0;\d+;\d+M/;
const drag = /\x1b\[<32;\d+;\d+M/;
const release = /\x1b\[<0;\d+;\d+m/;

async function openTerminal(page) {
  const baseURL = getBaseURL(state);
  const linkURL = `${baseURL}/api/version?link=osc8`;
  const webURL = `${baseURL}/api/version?link=plain`;
  const inputFile = path.join(state.configDir, `link-gestures-${randomUUID()}.log`);
  const output = `\x1b[?1002h\x1b[?1006h\x1b]8;;${linkURL}\x1b\\${label}\x1b]8;;\x1b\\   ordinary text\r\n${webURL}`;
  const id = state.inst.sessions.create({
    name: 'Link gestures',
    shell: process.execPath,
    cwd: state.configDir,
    args: [
      '-e',
      `const fs = require('node:fs');
       process.stdin.setRawMode(true);
       process.stdin.on('data', (data) => {
         fs.appendFileSync(${JSON.stringify(inputFile)}, data);
         if (data.toString() === 's') process.stdout.write(${JSON.stringify(output)});
       });`,
    ],
  });
  const dialogs = [];
  page.on('dialog', async (dialog) => {
    dialogs.push(dialog.message());
    if (dialog.message().includes(linkURL)) await dialog.accept();
    else await dialog.dismiss();
  });
  await page.goto(`${baseURL}/terminal?session=${id}`);
  await page.bringToFront();
  await expect.poll(() => state.inst.sessions.get(id).clients.size).toBe(1);
  const pane = page.locator('[data-testid="terminal-pane"][data-visible="true"]');
  const input = pane.locator('.xterm-helper-textarea');
  await input.press('s');
  await expect(pane.locator('.xterm-rows')).toContainText(webURL);
  const screen = await pane.locator('.xterm-screen').boundingBox();
  const cellHeight = await pane
    .locator('.xterm-rows > div')
    .first()
    .evaluate((row) => row.offsetHeight);
  const cellWidth = await pane
    .locator('.xterm-char-measure-element')
    .filter({ hasText: '================================' })
    .evaluate((el) => el.getBoundingClientRect().width / el.textContent.length);
  return {
    linkURL,
    webURL,
    dialogs,
    input,
    link: { x: screen.x + cellWidth * 3.5, y: screen.y + cellHeight * 0.5 },
    plainLink: { x: screen.x + cellWidth * 3.5, y: screen.y + cellHeight * 1.5 },
    text: { x: screen.x + cellWidth * (label.length + 5.5), y: screen.y + cellHeight * 0.5 },
    received: () => fs.readFileSync(inputFile, 'utf8'),
  };
}

async function expectPopup(page, action, url) {
  const [popup] = await Promise.all([page.waitForEvent('popup'), action()]);
  await popup.waitForURL(url);
  await popup.close();
  await page.bringToFront();
}

test('desktop link clicks open locally while ordinary clicks reach the terminal', async ({
  page,
}) => {
  const terminal = await openTerminal(page);
  await expectPopup(
    page,
    () => page.mouse.click(terminal.link.x, terminal.link.y),
    terminal.linkURL,
  );
  await expectPopup(
    page,
    () => page.mouse.click(terminal.plainLink.x, terminal.plainLink.y),
    terminal.webURL,
  );
  await terminal.input.press('m');
  await expect.poll(terminal.received).toBe('sm');
  expect(terminal.dialogs).toHaveLength(1);

  await page.mouse.click(terminal.text.x, terminal.text.y);
  await expect.poll(terminal.received).toMatch(press);
  await expect.poll(terminal.received).toMatch(release);
});

test('a desktop drag starting on a link sends a complete gesture to the terminal', async ({
  page,
}) => {
  const terminal = await openTerminal(page);
  await page.mouse.move(terminal.link.x, terminal.link.y);
  await page.mouse.down();
  await page.mouse.move(terminal.text.x, terminal.text.y);
  await page.mouse.move(terminal.link.x, terminal.link.y);
  await page.mouse.up();
  await expect
    .poll(terminal.received)
    .toMatch(new RegExp(`${press.source}${drag.source}.*${release.source}`));
  expect(terminal.dialogs).toEqual([]);
  expect(page.context().pages()).toHaveLength(1);
});

test.describe('touch terminal', () => {
  test.use({ hasTouch: true, viewport: { width: 410, height: 820 } });

  test('tapping links opens local tabs and tapping ordinary text still reaches the terminal', async ({
    page,
  }) => {
    const terminal = await openTerminal(page);
    await expectPopup(
      page,
      () => page.touchscreen.tap(terminal.link.x, terminal.link.y),
      terminal.linkURL,
    );
    await expectPopup(
      page,
      () => page.touchscreen.tap(terminal.plainLink.x, terminal.plainLink.y),
      terminal.webURL,
    );
    await page.touchscreen.tap(terminal.text.x, terminal.text.y);
    await expect.poll(terminal.received).toMatch(new RegExp(`^s${press.source}${release.source}$`));
    expect(terminal.dialogs).toHaveLength(1);
    await expect(terminal.input).toBeFocused();
  });
});
