A cloud workspace is a person's own igni running in a VM that Fleet starts for them. The desktop app offers it with the **This computer · Cloud** switch. The switch stays disabled until every requirement below is met, and the app says which one is missing.

## The order the server checks them

igni server answers the desktop's question with the first requirement that fails, in this order. Each code is the `reason` the server returns; the sentence is what the desktop app shows beside the disabled switch.

| Order | `reason` | What is missing | The desktop app says |
|---|---|---|---|
| 1 | `fleet_not_configured` | `FLEET_GATEWAY_URL` is not set | Your server has no cloud workspaces set up. |
| 2 | `not_licensed` | the licence has no Fleet module, or it has run out | Cloud workspaces aren't in your licence. |
| 3 | `inactive` | the person is not an active member of the organisation | Your account isn't active for cloud workspaces. |
| 4 | `group_local_only` | the person's group runs igni on their computer only | Your group runs igni on this computer only. |

The gateway and node agent registration, and the desktop's sign-in, are not in this list because the server does not check them: without them the switch shows but the cloud does not start, or the app never asks.

## 1. The gateway's address: `FLEET_GATEWAY_URL`

Set it to the gateway's public URL, the one the desktop app reaches, for example `https://fleet.igni.example.com`. The server publishes it as `igni_gateway` in `/.well-known/openid-configuration`, and the desktop app connects there. Empty means this deployment has no cloud workspaces.

- **Helm:** `fleetGatewayUrl` in your values.
- **Docker Compose or `.env`:** `FLEET_GATEWAY_URL`.

Check it with:

```bash
curl -s https://igni.example.com/.well-known/openid-configuration | jq .igni_gateway
```

`null` means it is not set.

## 2. A licence with Fleet

The installed licence must include the Fleet module and still be valid. Install it in the portal under **Server › All extensions**, on the **Licence** tab (`/services?tab=licence`), which shows each module's state. See [Licensing and evaluations](/docs/server/licensing-and-evaluations).

## 3. The gateway and node agent, approved

Fleet's gateway and each node agent register with igni server as platform clients on their first start. A super admin approves each one in the portal under **Server › Platform** (the page at `/platform`; a component's own page is `/platform/{client_id}`), after comparing the key thumbprint with the one the component logged; Home's **Needs you** points to a component waiting there. Platform components serve every organisation and are offered to none, so they are not on the extensions pages. Until they are approved, the gateway cannot read who has a cloud workspace and no VM starts.

## 4. An active member

The person must be an active member of the organisation. An invited person becomes active when they sign up; a deactivated one gets no cloud workspace. Their state is on the portal's **Team** page.

People sign up only with an address on a domain an organisation owns. A super admin adds the domain on that organisation's own page, under **Server › Organisations**. See [Administering your organisation](/docs/server/administering-your-organisation).

## 5. A group that allows the cloud

The person's group must not run igni on the computer only. In the portal, open **Groups**, the group, and choose where igni runs:

- **This computer and the cloud** (`local_and_cloud`): the switch shows and the person chooses.
- **Cloud only** (`cloud`): the desktop app connects only to the cloud workspace.
- **This computer only** (`local`): no cloud workspace.

A change reaches the person's desktop within seconds.

## 6. The desktop app, signed in to both addresses

The desktop app signs in with two addresses: the **server address** (the API, `PUBLIC_BASE_URL`) and the **portal address** (`PORTAL_BASE_URL`). Set both when the portal is served on a different address from the API. Otherwise the app opens the sign-in page `/cli-auth` on the API, which answers 404. Publishing both through your domain's discovery file means nobody types them; see [Administering your organisation](/docs/server/administering-your-organisation).

Until the app is signed in it says "Sign in to use cloud workspaces.", and with no server "Connect to an igni server to use cloud workspaces."

## The address the VMs use for igni server

Each VM's igni talks to igni server too. By default the gateway hands every VM the address the gateway itself uses for igni server (`igni_server.url` in the gateway's configuration). When that address is one the VMs cannot reach, such as an internal name or a private network, set the VMs' address in the gateway's `igni_server.managed_settings`, writing it out instead of `{api_url}`:

```toml
[igni_server]
url = "http://igni-api.internal:8000"
managed_settings = """
update_check_ttl: 0
api_url: "https://igni.example.com"
"""
```

## Optional: what a workspace gets

None of these stops the switch; each changes what a cloud workspace has once it starts. See [Administering your organisation](/docs/server/administering-your-organisation).

- **A VM profile.** A person's workspace runs on their group's profile (set on the group's **General** tab), else the organisation's default ("Standard"). **Cloud workspaces › Assignments** shows who gets which.
- **Named secrets.** Values igni puts in the workspace's shell environment — the organisation's, then the profile's, the group's and the person's own — set on the portal; a person's session on their own computer gets none. A **sealed** secret never enters a workspace: only the services it names may use it.

## Optional: Auto's last check in the cloud

Auto mode's last check on commands is the decision model (Laya). VMs don't carry it: they ask igni server, which
relays to a decisions service run beside it. Set `DECISIONS_URL` and `DECISIONS_SECRET` (Helm:
`decisions.enabled`); see [Running the decision model](/docs/server/running-the-decision-model). Without it, Auto in
a cloud workspace decides by its rules alone, and the VM's log says so once.

## Upgrading

Upgrade Fleet's node agents first, then the gateway, then igni server.

## Where to go next

- **[Server configuration reference](/docs/server/server-configuration)**: every setting, including `FLEET_GATEWAY_URL`.
- **[Administering your organisation](/docs/server/administering-your-organisation)**: groups, domains and the discovery file.
- **[Licensing and evaluations](/docs/server/licensing-and-evaluations)**: the licence file and its modules.
