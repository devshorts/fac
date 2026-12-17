import type { BaseBranchFailure } from '../../engine/engine-contracts.js';

import { baseBranchFailureLabel } from '../../views/base-branch-label.js';
import { StatusRow } from '../status-row.js';
import { webLinkUrl } from '../terminal/terminal-hyperlink.js';
import { StyledLineText } from '../text/styled-line.js';
import { span } from '../text/styled-text.js';
import { truncateSpans } from '../text/word-wrap.js';

export interface BaseBranchWarningProps {
  readonly failure: BaseBranchFailure;
  readonly width: number;
}

/** One red row that says the base branch fails its checks; its first sentence links to the failed run. */
export function BaseBranchWarning({ failure, width }: BaseBranchWarningProps) {
  const { lead, detail, runUrl } = baseBranchFailureLabel(failure);
  const url = webLinkUrl(runUrl);
  const spans = [span(lead, 'red', url === undefined ? {} : { underline: true, url }), span(` ${detail}`, 'red')];

  return (
    <StatusRow width={width}>
      <StyledLineText line={{ spans: truncateSpans(spans, width) }} />
    </StatusRow>
  );
}
