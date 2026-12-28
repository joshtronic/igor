const names = [
  'chromium',
  'chromium-browser',
  'google-chrome',
  'google-chrome-stable',
];

const apps = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];

export function findBrowser(
  which: (bin: string) => string | null,
  exists: (path: string) => boolean,
): string | undefined {
  for (const name of names) {
    const found = which(name);
    if (found !== null) {
      return found;
    }
  }
  return apps.find(exists);
}
