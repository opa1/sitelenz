import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { marked } from 'marked';

const [guide, layout] = await Promise.all([
  readFile(new URL('../docs/guide.md', import.meta.url), 'utf8'),
  readFile(new URL('../docs/layout.html', import.meta.url), 'utf8'),
]);

// This build only renders the Markdown checked into this repository.
const content = marked.parse(guide, { gfm: true, async: false });
const fontOutput = new URL('../public/docs-assets/fonts/', import.meta.url);
await mkdir(fontOutput, { recursive: true });
await Promise.all([
  writeFile(
    new URL('../public/mcp-guide.html', import.meta.url),
    layout.replace('<!-- guide -->', () => content),
  ),
  ...['public-sans', 'dm-sans', 'geist-mono'].flatMap((font) => {
    const source = new URL(`../node_modules/@fontsource-variable/${font}/`, import.meta.url);
    return [
      copyFile(new URL(`files/${font}-latin-wght-normal.woff2`, source), new URL(`${font}.woff2`, fontOutput)),
      copyFile(new URL('LICENSE', source), new URL(`${font}-LICENSE.txt`, fontOutput)),
    ];
  }),
]);
