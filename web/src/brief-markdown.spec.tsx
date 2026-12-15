import { render } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { HOSTILE_BRIEF } from '../../src/testing/web-fixture.js';
import { BriefMarkdown } from './brief-markdown.js';

describe('BriefMarkdown', () => {
  it('renders raw HTML in a brief as literal text, never as elements', () => {
    const { container } = render(<BriefMarkdown source={HOSTILE_BRIEF} />);

    expect(container.querySelector('script, img')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(container.querySelector('h1')?.textContent).toBe('Hostile');
  });

  it('drops javascript: links and keeps https links', () => {
    const { container } = render(
      <BriefMarkdown source={'[x](javascript:alert(1)) and [docs](https://example.com/)'} />
    );

    const hrefs = [...container.querySelectorAll('a')].map(link => link.getAttribute('href') ?? '');
    expect(hrefs.some(href => href.startsWith('javascript:'))).toBe(false);
    expect(hrefs).toContain('https://example.com/');
  });

  it('renders GitHub tables', () => {
    const { container } = render(<BriefMarkdown source={'| a | b |\n|---|---|\n| 1 | 2 |'} />);

    expect(container.querySelector('table td')?.textContent).toBe('1');
  });
});

describe('web sources', () => {
  it('never inject raw HTML', () => {
    const dir = path.dirname(new URL(import.meta.url).pathname);

    const offenders = fs
      .readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter(name => /\.(ts|tsx)$/.test(name) && !name.endsWith('.spec.tsx'))
      .filter(name => /dangerouslySetInnerHTML|rehype-raw/.test(fs.readFileSync(path.join(dir, name), 'utf8')));

    expect(offenders).toEqual([]);
  });
});
