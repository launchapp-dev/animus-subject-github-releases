# animus-subject-github-releases

GitHub releases subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-github-releases --signature-policy strict
```

## Configuration

Required environment:

- `GITHUB_TOKEN`
- `GITHUB_OWNER`
- `GITHUB_REPO`

Optional environment:

- `GITHUB_API_URL` defaults to `https://api.github.com`.
- `GITHUB_WEB_URL` defaults to `https://github.com`.
- `GITHUB_API_VERSION` defaults to `2026-03-10`.
- `GITHUB_RELEASE_DRAFT` filters draft releases locally.
- `GITHUB_RELEASE_PRERELEASE` filters prereleases locally.
- `GITHUB_RELEASE_QUERY` applies a local text query to list calls.

## Subject Kind

This plugin serves `github.release` subjects. Subject ids are shaped as:

```text
github.release:42
```

The plugin lists, reads, creates, and updates GitHub releases. Release tag,
draft/prerelease state, assets, author, tarball/zipball URLs, and publication
metadata are preserved in `custom`.
