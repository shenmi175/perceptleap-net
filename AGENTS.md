# IsletLink repository guide for coding agents

Read [README.md](README.md) for supported platforms and [llms.txt](llms.txt) for scope and source links. Reply in the user's language. For a deployment request, identify the target role before picking a command. User-facing copyable workflows live in [docs/ai-deploy.md](docs/ai-deploy.md).

## Choose the correct target

| Task | Read first | Source of truth |
| --- | --- | --- |
| Join a desktop or phone | [Client guide](docs/getting-started.md), [pairing](docs/pairing.md) | desktop/setup.js, desktop/pair-view.js, mobile/android/ |
| Provision a control site | [Site guide](server/README.md) | configure.py, deploy.sh, server/compose.yaml, server/config.yaml |
| Integrate an existing identity provider | [Device service](server/devices/README.md) | server/identity/, server/devices/session.mjs |
| Connect a workload host | [Server guide](docs/servers.md) | native/isletctl or docker/agent/serverctl |
| Policy, loss and audit | [Endpoint controls](docs/infrastructure-035.md), [Server matrix](docs/access-033.md) | server/devices/{fleet,groups,policy,peers,retire,audit}.mjs |
| Discover an app or connect a NAS | [Private HTTPS](docker/nas/README.md) | server/devices/catalog.mjs, docker/nas/, access/private_dns.py |
| Diagnose connectivity | [Diagnostics](docs/net-01-07.md) | agent/transport.go, desktop/devices/reach.js, native/isletctl |
| Backup or restore | [Recovery guide](server/backup/README.md) | server/backup/archive.py, server/backup/agent.py |
| Build or package | [Build guide](docs/build.md) | build.sh, packaging/, native/build.sh, docker/agent/package.sh |

## Deployment boundaries

- Start with the user's goal, existing checkout, branch, target host, active network identity and access constraints. Preserve unrelated changes. Distinguish management workstation, control host, independent Authentik host and workload nodes. A user joining a network does not need SSH or a control server installation.
- Run repository commands from its root unless the guide names another host or directory. Inspect scripts at the selected revision. Check before creating local.json. The root deploy script renders .local/ on every run. Edit source templates or local inputs, never treat generated files as permanent edits.
- `./deploy.sh plan` renders locally. `./deploy.sh check` reads the deployed site and tests public endpoints. Both write generated local files. The other deployment modes change the target. The all mode does not install Authentik, initialize policy, enable rotation, configure backup or grant fleet administration.
- Use only authorized machines and changes. Preserve a separate management path before restarting the tunnel. Never run bootstrap.sh on an established or uncertain site. It sets the policy. Keep existing SSH host verification, TLS checks, OIDC restrictions and update verification intact.
- Publishing directory metadata never authorizes a port. Model the source, destination, protocol and direction. Preview any site-wide mode change before confirmation. Use isolated fixtures for revocation and outage tests. Treat the gateway PKI volume as a private signing credential.
- Keep local.json, .local/, secrets, live volumes, user profiles, signing keys, backup archives and tokens out of commits and reports. Arrange interactive entry of passwords, invitations and confirmations outside model-visible logs. Report sanitized evidence. Never auto-approve an unknown device.
- Treat the public repository, release attachments and local build outputs as separate artifacts. Verify version and checksum. Do not infer release availability from a version constant. Only publish or change access scopes when requested.

## Development and verification

- The Go service in agent/ performs desktop automation. The Linux native host uses native/isletctl and systemd. Docker uses a separate userspace engine. Keep these identities separate. Preserve legacy package names for upgrades.
- Use local checks appropriate to the edit. For documentation run `python3 tests/docs.py`. For deployment rendering run `bash tests/deploy.sh`. For Go run `(cd agent && go test ./...)`. For JS install locked dependencies in server/devices and run `node --test tests/*.test.js server/devices/test/*.test.mjs` from the root.
- Docker labs require local images, TUN and container privileges. Read the individual lab before running it. Never apply isolated lab policies or fault injection to a live network.
- Report the revision, verified behavior, untested platforms, actions still requiring the operator, and rollback path. A successful build is not a device test. A healthy control endpoint alone does not prove application access.
