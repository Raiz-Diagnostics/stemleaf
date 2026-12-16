# Security policy

## Reporting a vulnerability

Please report it privately; do not open a public issue or pull request for it.

Use GitHub's private vulnerability reporting on the repository: open the **Security** tab at
<https://github.com/Raiz-Diagnostics/stemleaf> and choose **Report a vulnerability**. Include what you found,
how to reproduce it (the request or input, and whether it needs a signed-in user), and what you think the impact is.
Do not include real patient data in a report.

This is a small project. We aim to acknowledge a report within a week and to say what we plan to do about it, but we
cannot promise a fix date.

## Supported versions

Only the latest release (the current default branch) is supported. Fixes are not backported.

## Scope

What Stemleaf is meant to protect and how is described in "Security and data handling" in the README and in
`docs/security-review.md`, which also lists what is deliberately not in place. In scope: the Node server (`server/`),
its input handling (tables, formulas, workspace files, anything that ends up in HTML), per-user isolation when the
HTTP server is run with authentication, and the saved HTML documents. Out of scope: the security of a deployment you
configured yourself (your identity provider, network, container host and TLS), and Claude and the hosts that render
the tiles.

Stemleaf is not approved for protected health information or identifiable patient data, and running it does not make
a deployment compliant with any regulation.
