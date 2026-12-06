const { test, expect } = require('@playwright/test');
const { setupSharedServer, getBaseURL } = require('./e2e-helpers');

const state = setupSharedServer(test);
const redRectangle = '\x1bPq"1;1;48;12#0;2;100;0;0!48~-!48~\x1b\\';
const redPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAADAAAAAMCAIAAACr2KkGAAAAI0lEQVR4nGP4z8AwqNDAu2DUQaMOGnXQqIMGGRp4Fwx2BwEAkWw930jHAEAAAAAASUVORK5CYII=',
  'base64',
);
const itermImage = `\x1b]1337;File=size=${redPng.length};inline=1:${redPng.toString('base64')}\x07`;

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

function hasRedImagePixels(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('.xterm-image-layer');
    const ctx = canvas?.getContext('2d');
    if (!ctx || !canvas.width || !canvas.height) return false;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === 255 && data[i + 1] === 0 && data[i + 2] === 0 && data[i + 3] === 255) {
        return true;
      }
    }
    return false;
  });
}

for (const [format, sequence] of [
  ['Sixel', redRectangle],
  ['iTerm2 inline images', itermImage],
]) {
  test(`renders ${format} from a PTY and restores the image on reload`, async ({
    page,
    request,
  }) => {
    const baseURL = getBaseURL(state);
    const apiResponse = await request.get(baseURL + '/api/config');
    expect(apiResponse.headers()['content-security-policy']).not.toContain("'wasm-unsafe-eval'");
    const sessionId = state.inst.sessions.create({
      name: `${format} test`,
      shell: process.execPath,
      cwd: state.configDir,
      args: [
        '-e',
        [
          'process.stdin.setRawMode(true);',
          "process.stdin.on('data', () => {",
          '  process.stdout.write(' + JSON.stringify(sequence) + ');',
          "  process.stdout.write('\\nText after image\\n');",
          '});',
        ].join('\n'),
      ],
    });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));

    const response = await page.goto(baseURL + '/terminal?session=' + sessionId);
    expect(response.headers()['content-security-policy']).toContain("'wasm-unsafe-eval'");
    const pane = page.locator('[data-testid="terminal-pane"][data-visible="true"]');
    const rows = pane.locator('.xterm-rows');
    await expect.poll(() => state.inst.sessions.get(sessionId).clients.size).toBe(1);
    await pane.locator('.xterm-helper-textarea').press('i');
    await expect(rows).toContainText('Text after image');
    await expect.poll(() => hasRedImagePixels(page)).toBe(true);

    await page.reload();
    await expect(rows).toContainText('Text after image');
    await expect.poll(() => hasRedImagePixels(page)).toBe(true);
    expect(errors).toEqual([]);
  });
}
