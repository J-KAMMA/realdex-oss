# Security policy

RealDEX is an unaudited experiment. It has been reviewed by nobody but its
author. Do not use it with assets you cannot afford to lose. The contracts have
no owner, pause, upgrade or recovery path, so nobody can reverse a mistaken
transaction.

## Reporting a vulnerability

Report privately through GitHub: open the **Security** tab of this repository
and choose **Report a vulnerability**. Do not open a public issue for a
vulnerability.

Please include:

- the commit you tested and how to reproduce the problem;
- what an attacker gains (funds, signatures, data) and under which conditions;
- whether the problem is in the contracts, the wallet signer, the web UI, the
  node, or the relay.

There is no bug bounty and no guaranteed response time. This is a volunteer
project. Reports are read, and fixes are published as new commits. Deployed
contracts cannot be patched; a fix means a new deployment.

## Scope

In scope: the source code in this repository.

Out of scope: third-party contracts, RPC hosts, wallets and bridges, and any
deployment you or others made. The project runs no frontend, relay, RPC or
deployment of its own.

## Supported versions

Only the latest commit on the default branch.

## Design notes

How the code checks deployments, quotes, bridges and recovery, and why it
fails closed, is described in `docs/SECURITY-DESIGN.md`. Read it before
changing anything that signs, sends or verifies.
