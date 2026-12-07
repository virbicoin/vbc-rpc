# Security Policy

VBC RPC is the status page of the VirBiCoin public JSON-RPC endpoint,
[rpc.virbicoin.com](https://rpc.virbicoin.com). It shows the state of each node and explains
how to use the endpoint. The JSON-RPC requests themselves (`POST`) go from the reverse proxy
straight to the nodes and do not pass through this application.

## Supported Versions

Only the latest commit of `main` is supported: the production servers run it.

## Reporting a Vulnerability

**Do not open a public issue, pull request or discussion for a security problem.**

Report it privately through either channel:

1. **GitHub Security Advisories (preferred).** Open the repository's
   [**Security** tab → **Report a vulnerability**](https://github.com/virbicoin/vbc-rpc/security/advisories/new).
   Only you and the maintainers see the advisory.
2. **Email.** Write to [security@virbicoin.com](mailto:security@virbicoin.com). The project
   does not publish a PGP key, so email is not end-to-end encrypted: for details that must stay
   confidential, use the GitHub channel or ask in your first message for another way to send
   them.

Please include the affected part, the impact, and steps or a script that reproduce it. We aim
to acknowledge a report within a few business days. There is no paid bug bounty.

## Scope

In scope, for example: a way to make the status API (`/api/nodes`, `/api/nodes/:name`) send
the nodes many requests despite its cache and rate limit, to read a node's address or a
connection error from its answers, or to run script in a visitor's browser.

A problem in a node client or in the JSON-RPC methods the public endpoint serves belongs to
[go-virbicoin](https://github.com/virbicoin/go-virbicoin/security/advisories/new) (Gvbc) or
[open-virbicoin](https://github.com/virbicoin/open-virbicoin/security/advisories/new) (Ovbc).
