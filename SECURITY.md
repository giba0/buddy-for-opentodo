# Security policy

## Supported versions

Only the newest preview release receives fixes.

## Reporting a vulnerability

Please **do not** open a public issue for a security problem.

Use GitHub's private reporting: [**Report a vulnerability**](https://github.com/giba0/buddy-for-opentodo/security/advisories/new). Include the version, the operating system, what an attacker could do, and the steps to see it. Never include a real API token or personal data.

This is a volunteer project, so no response time is promised. You will be credited in the advisory unless you ask not to be.

## Scope

In scope: this application, for example exposure of the API token, requests sent to an unintended server, or content from the server running code in the app.

Problems in the OpenTodo server or web app belong to [OpenTodo](https://open-todo.app/).

## What users should know

- The token has full access to your account. Revoke it in OpenTodo if a computer is lost.
- Release builds are not signed by a certificate authority yet. Download them only from this repository's releases.
- **Install and restart** accepts only a package signed with this project's update key. That is not an Apple or Microsoft signature.

See [Settings and privacy](guide/settings-and-privacy.md) for what is stored and sent.
