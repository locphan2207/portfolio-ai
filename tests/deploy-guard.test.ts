import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const DEPLOY_SCRIPT = path.resolve(process.cwd(), 'scripts', 'deploy.sh');

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Loc Phan',
      GIT_AUTHOR_EMAIL: 'locphan2207@gmail.com',
      GIT_COMMITTER_NAME: 'Loc Phan',
      GIT_COMMITTER_EMAIL: 'locphan2207@gmail.com',
    },
  }).trim();
}

function runDeployDryRun(repoDir: string) {
  return spawnSync('bash', [DEPLOY_SCRIPT, '--dry-run'], {
    cwd: repoDir,
    encoding: 'utf8',
    env: {
      ...process.env,
      DEPLOY_REPO_ROOT: repoDir,
    },
  });
}

function createTempRepoPair(): { root: string; originDir: string; localDir: string; peerDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-ai-deploy-guard-'));
  const originDir = path.join(root, 'origin.git');
  const localDir = path.join(root, 'local');
  const peerDir = path.join(root, 'peer');

  fs.mkdirSync(originDir);
  git(originDir, ['init', '--bare', '--initial-branch=main']);

  git(root, ['clone', originDir, localDir]);
  git(localDir, ['checkout', '-b', 'main']);
  fs.writeFileSync(
    path.join(localDir, '.firebaserc'),
    JSON.stringify({ projects: { default: 'portfolio-ai-locphan' } }, null, 2) + '\n',
  );
  fs.writeFileSync(path.join(localDir, 'README.md'), '# test\n');
  git(localDir, ['add', '.']);
  git(localDir, ['commit', '-m', 'initial commit']);
  git(localDir, ['push', '-u', 'origin', 'main']);

  git(root, ['clone', originDir, peerDir]);
  return { root, originDir, localDir, peerDir };
}

test('scripts/deploy.sh enforces clean main == origin/main and stamps git-sha', () => {
  const { root, localDir, peerDir } = createTempRepoPair();
  try {
    // 1. Clean main == origin/main passes --dry-run and stamps 12-char git-sha
    const headSha = git(localDir, ['rev-parse', '--short=12', 'HEAD']);
    const cleanRes = runDeployDryRun(localDir);
    assert.equal(cleanRes.status, 0, cleanRes.stderr);
    assert.match(cleanRes.stdout, /Deploy guard passed: branch=main/);
    assert.match(cleanRes.stdout, new RegExp(`--labels=managed-by=antigravity,git-sha=${headSha}`));

    // 2. Blocks uncommitted changes on main
    fs.writeFileSync(path.join(localDir, 'README.md'), '# dirty\n');
    const dirtyRes = runDeployDryRun(localDir);
    assert.notEqual(dirtyRes.status, 0);
    assert.match(dirtyRes.stderr, /uncommitted changes/i);
    git(localDir, ['checkout', '--', 'README.md']);

    // 3. Blocks feature branches
    git(localDir, ['checkout', '-b', 'feat/branch-deploy']);
    const branchRes = runDeployDryRun(localDir);
    assert.notEqual(branchRes.status, 0);
    assert.match(branchRes.stderr, /Current branch is 'feat\/branch-deploy', not 'main'/);
    git(localDir, ['checkout', 'main']);

    // 4. Blocks detached HEAD
    git(localDir, ['checkout', '--detach', 'HEAD']);
    const detachedRes = runDeployDryRun(localDir);
    assert.notEqual(detachedRes.status, 0);
    assert.match(detachedRes.stderr, /DETACHED/);
    git(localDir, ['checkout', 'main']);

    // 5. Blocks stale main behind origin/main (parallel PR merged elsewhere)
    fs.writeFileSync(path.join(peerDir, 'README.md'), '# peer update\n');
    git(peerDir, ['add', 'README.md']);
    git(peerDir, ['commit', '-m', 'peer merged PR']);
    git(peerDir, ['push', 'origin', 'main']);
    const behindRes = runDeployDryRun(localDir);
    assert.notEqual(behindRes.status, 0);
    assert.match(behindRes.stderr, /does not match origin\/main.*behind=1, ahead=0/);

    // 6. Pulling origin/main restores passing deploy guard with new SHA
    git(localDir, ['pull', '--ff-only', 'origin', 'main']);
    const updatedSha = git(localDir, ['rev-parse', '--short=12', 'HEAD']);
    assert.notEqual(updatedSha, headSha);
    const syncedRes = runDeployDryRun(localDir);
    assert.equal(syncedRes.status, 0, syncedRes.stderr);
    assert.match(syncedRes.stdout, new RegExp(`git-sha=${updatedSha}`));

    // 7. Blocks unpushed local commit on main (ahead of origin/main)
    fs.writeFileSync(path.join(localDir, 'README.md'), '# local unpushed\n');
    git(localDir, ['add', 'README.md']);
    git(localDir, ['commit', '-m', 'unpushed local commit']);
    const aheadRes = runDeployDryRun(localDir);
    assert.notEqual(aheadRes.status, 0);
    assert.match(aheadRes.stderr, /does not match origin\/main.*behind=0, ahead=1/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
