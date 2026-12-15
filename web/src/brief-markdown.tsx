import type { ComponentProps } from 'react';

import Markdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';

import { rawHtmlAsText } from './raw-html-as-text.js';

const REMARK_PLUGINS = [remarkGfm, rawHtmlAsText];
const REHYPE_PLUGINS = [rehypeSanitize];

function ExternalLink(props: ComponentProps<'a'>) {
  return <a {...props} target="_blank" rel="noopener noreferrer" />;
}

/** A task's brief as GitHub markdown; raw HTML shows as text and links keep only safe schemes. */
export function BriefMarkdown({ source }: { source: string }) {
  return (
    <div className="markdown">
      <Markdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS} components={{ a: ExternalLink }}>
        {source}
      </Markdown>
    </div>
  );
}
