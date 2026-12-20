import type {
  AddWorktreeRequest,
  ContentId,
  DeleteBranchRequest,
  DiffBases,
  DiffNoIndexRequest,
  FetchBranchRequest,
  GitService,
  RemoteBranchRequest,
  RemoveWorktreeRequest,
  ReplaceRemoteBranchRequest,
  UnifiedDiffRequest,
  WorktreeChanges,
} from '../git/git-service.js';

/**
 * A real GitService whose fetchBranch throws `error` for one branch, for failures real git never raises, such as a
 * plain Error. Every other call goes to the wrapped service.
 */
export class FailingFetchGit implements GitService {
  constructor(
    private readonly git: GitService,
    private readonly failing: { branch: string; error: Error }
  ) {}

  addWorktree(request: AddWorktreeRequest): void {
    this.git.addWorktree(request);
  }

  branchExists(repoRoot: string, branch: string): boolean {
    return this.git.branchExists(repoRoot, branch);
  }

  checkoutRoot(cwd: string): string {
    return this.git.checkoutRoot(cwd);
  }

  contentIds(cwd: string, files: readonly string[]): Record<string, ContentId> {
    return this.git.contentIds(cwd, files);
  }

  currentBranch(cwd: string): string | undefined {
    return this.git.currentBranch(cwd);
  }

  deleteBranch(request: DeleteBranchRequest): void {
    this.git.deleteBranch(request);
  }

  deleteRemoteBranch(request: RemoteBranchRequest): void {
    this.git.deleteRemoteBranch(request);
  }

  diffNoIndex(request: DiffNoIndexRequest): string {
    return this.git.diffNoIndex(request);
  }

  fastForward(cwd: string, commit: string): void {
    this.git.fastForward(cwd, commit);
  }

  fetchBranch(request: FetchBranchRequest): string {
    if (request.branch === this.failing.branch) {
      throw this.failing.error;
    }

    return this.git.fetchBranch(request);
  }

  forkPoint(cwd: string, ref: string): string | undefined {
    return this.git.forkPoint(cwd, ref);
  }

  hasAnyRemote(cwd: string): boolean {
    return this.git.hasAnyRemote(cwd);
  }

  hasBeenAt(cwd: string, at: { branch: string; commit: string }): boolean {
    return this.git.hasBeenAt(cwd, at);
  }

  isAncestor(cwd: string, range: { ancestor: string; descendant: string }): boolean {
    return this.git.isAncestor(cwd, range);
  }

  isClean(cwd: string): boolean {
    return this.git.isClean(cwd);
  }

  listFiles(cwd: string, pathspec: string): string[] {
    return this.git.listFiles(cwd, pathspec);
  }

  mainRepoRoot(cwd: string): string {
    return this.git.mainRepoRoot(cwd);
  }

  mergeBase(cwd: string, ref: string, bases: DiffBases): string {
    return this.git.mergeBase(cwd, ref, bases);
  }

  pruneWorktrees(repoRoot: string): void {
    this.git.pruneWorktrees(repoRoot);
  }

  readFileAt(cwd: string, at: { ref: string; file: string }): string | undefined {
    return this.git.readFileAt(cwd, at);
  }

  rebaseOnto(cwd: string, range: { onto: string; upstream: string }): void {
    this.git.rebaseOnto(cwd, range);
  }

  remoteBranchExists(request: RemoteBranchRequest): boolean {
    return this.git.remoteBranchExists(request);
  }

  removeWorktree(request: RemoveWorktreeRequest): void {
    this.git.removeWorktree(request);
  }

  replaceRemoteBranch(request: ReplaceRemoteBranchRequest): void {
    this.git.replaceRemoteBranch(request);
  }

  resetHard(cwd: string, commit: string): void {
    this.git.resetHard(cwd, commit);
  }

  revParse(cwd: string, ref: string): string {
    return this.git.revParse(cwd, ref);
  }

  setTrackingBranch(cwd: string, input: { remote: string; branch: string; commit: string }): void {
    this.git.setTrackingBranch(cwd, input);
  }

  async unifiedDiff(request: UnifiedDiffRequest): Promise<string> {
    return this.git.unifiedDiff(request);
  }

  async worktreeChanges(cwd: string, bases: DiffBases): Promise<WorktreeChanges> {
    return this.git.worktreeChanges(cwd, bases);
  }
}
