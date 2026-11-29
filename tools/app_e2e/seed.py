"""Seed a throwaway igni server with the account the app signs in with.

The desktop/web app's end-to-end suite signs in to a *real* igni
server, through the server's own portal, in a browser. For that to
mean anything the server needs an account to sign in with and an
organisation for that account to belong to — the app's own sign-in
path ends at ``POST /v1/cli/token``, which issues an org-scoped token
and refuses anybody who is not an active member of the organisation
they name.

Making the account needs the server's one-time code, and the server
hands that out by mail, which a test has no mail server for. It also
writes it to its own log when no relay is configured
(``LOG_SIGN_IN_CODES``), which is the seam the free-base journey uses
and the one this uses: the same code, from the same place, for the
same reason.

    python -m tools.app_e2e.seed \\
        --api http://127.0.0.1:17811 --api-log run/logs/api.log \\
        --out run/seed.json

The answer is written as JSON, because the caller is a shell script in
another repository and a shell script should not have to parse prose.
"""

from __future__ import annotations

import argparse
from dataclasses import asdict, dataclass
import json
from pathlib import Path
import re
import time
from typing import Any
import urllib.error
import urllib.request

#: The password every seeded account gets. It satisfies the server's
#: own policy (eight characters, an upper, a lower, a digit and a
#: special one), so the portal's sign-in form can use it unchanged.
DEFAULT_PASSWORD = 'E2e-Password-123!'

#: The address domain the seeded organisation owns. A name under a
#: top-level domain that does not exist, so nothing resolves it: the
#: app's own server discovery must find nothing published and fall back
#: to asking for the address, and it must do that quickly.
#:
#: Not ``.test`` or ``.example``: those are reserved, and the server
#: refuses an address on them.
DEFAULT_DOMAIN = 'acme-e2e-app.zzz'


class SeedError(RuntimeError):
    """The server refused something the seeder needed."""


@dataclass(frozen=True)
class Reply:
    """One HTTP answer from the server: its status and its parsed body."""

    status: int
    body: Any


class IgniServer:
    """The server's HTTP API, as the seeder talks to it."""

    def __init__(self, base: str, timeout: float = 20.0) -> None:
        self.base = base.rstrip('/')
        self.timeout = timeout

    def call(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        token: str | None = None,
        expect: tuple[int, ...] = (200,),
    ) -> Reply:
        """Make one call; raise :class:`SeedError` unless the status is one of ``expect``."""
        data = json.dumps(body).encode() if body is not None else None
        headers = {'Content-Type': 'application/json'} if data else {}
        if token:
            headers['Authorization'] = f'Bearer {token}'
        request = urllib.request.Request(f'{self.base}{path}', data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as answer:
                return Reply(answer.status, self._body_of(answer))
        except urllib.error.HTTPError as error:
            if error.code not in expect:
                raise SeedError(f'{method} {path} answered {error.code}: {error.read()[:300]!r}') from error
            return Reply(error.code, self._body_of(error))

    @staticmethod
    def _body_of(answer: Any) -> Any:
        """The answer's body, parsed as JSON when it is JSON."""
        raw = answer.read()
        if not raw:
            return None
        try:
            return json.loads(raw)
        except ValueError:
            return raw.decode('utf-8', 'replace')


class OneTimeCode:
    """The one-time code the server wrote to its own log."""

    def __init__(self, log_path: Path, kind: str, email: str) -> None:
        self.log_path = log_path
        self.kind = kind
        self.email = email

    def wait(self, timeout: float = 30.0) -> str:
        """The code, read out of the log once the server has written it."""
        pattern = re.compile(rf'{self.kind} code for {re.escape(self.email)} is (\d+)')
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                text = self.log_path.read_text(errors='replace')
            except OSError:
                text = ''
            found = pattern.findall(text)
            if found:
                return found[-1]
            time.sleep(0.3)
        raise SeedError(f'no {self.kind} code for {self.email} in {self.log_path}')


@dataclass(frozen=True)
class Seed:
    """What the seeder made: an account, its organisation, and a token for it."""

    email: str
    password: str
    first_name: str
    last_name: str
    org_id: str
    org_slug: str
    org_display_name: str
    access_token: str

    def as_json(self) -> str:
        """The seed, as the JSON the caller reads."""
        return json.dumps(asdict(self), indent=2)


class AccountSeeder:
    """The flow that makes the account and gives it an organisation."""

    def __init__(
        self,
        server: IgniServer,
        codes: OneTimeCode,
        email: str,
        password: str = DEFAULT_PASSWORD,
        first_name: str = 'Ada',
        last_name: str = 'Lovelace',
        org_display_name: str = 'Acme E2E',
    ) -> None:
        self.server = server
        self.codes = codes
        self.email = email
        self.password = password
        self.first_name = first_name
        self.last_name = last_name
        self.org_display_name = org_display_name

    def seed(self) -> Seed:
        """The account and the organisation it belongs to, ready to sign in with."""
        token = self.token()
        organisation = self.organisation(token)
        return Seed(
            email=self.email,
            password=self.password,
            first_name=self.first_name,
            last_name=self.last_name,
            org_id=str(organisation['id']),
            org_slug=str(organisation.get('slug') or ''),
            org_display_name=str(organisation.get('display_name') or self.org_display_name),
            access_token=token,
        )

    def token(self) -> str:
        """A token for the account: the one it already has, or a new one.

        A database that outlives one run already has the account, and
        signing it up again is refused — so the seeder signs it in
        first and only makes an account when there is none. That order
        matters for a second reason: signing up needs a one-time code,
        and the server refuses to send a second one for an address
        that still has an unspent one.
        """
        try:
            return self.sign_in()
        except SeedError:
            return self.sign_up()

    def sign_up(self) -> str:
        """The first account on an empty database, and the token it is handed."""
        self.server.call('POST', '/v1/send-sign-up-code', {'email': self.email}, expect=(200,))
        code = self.codes.wait()
        reply = self.server.call(
            'POST',
            '/v1/sign-up',
            {
                'first_name': self.first_name,
                'last_name': self.last_name,
                'email': self.email,
                'code': code,
                'password': self.password,
            },
            expect=(201,),
        )
        return str(reply.body['access_token'])

    def sign_in(self) -> str:
        """A token for an account that is already there."""
        reply = self.server.call(
            'POST',
            '/v1/sign-in',
            {'email': self.email, 'password': self.password},
            expect=(200,),
        )
        return str(reply.body['access_token'])

    def organisation(self, token: str) -> dict[str, Any]:
        """The organisation the account belongs to, made if it is not there yet."""
        existing = self.server.call('GET', '/v1/portal/organizations', token=token, expect=(200,)).body
        for organisation in existing or []:
            if organisation.get('display_name') == self.org_display_name:
                return dict(organisation)
        return self.create_organisation(token)

    def create_organisation(self, token: str) -> dict[str, Any]:
        """An organisation the account owns, so it is a member of one."""
        domain = self.email.rsplit('@', 1)[-1]
        reply = self.server.call(
            'POST',
            '/v1/portal/organizations',
            {'display_name': self.org_display_name, 'domains': [domain]},
            token=token,
            expect=(201,),
        )
        return dict(reply.body)


def main() -> None:
    """Seed the server named on the command line and write the answer out."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--api', required=True, help="the server's base URL")
    parser.add_argument('--api-log', required=True, help="the server's log, where the one-time code is written")
    parser.add_argument('--out', required=True, help='where to write the seed, as JSON')
    parser.add_argument('--email', default=f'ada@{DEFAULT_DOMAIN}')
    parser.add_argument('--password', default=DEFAULT_PASSWORD)
    args = parser.parse_args()

    server = IgniServer(args.api)
    codes = OneTimeCode(Path(args.api_log), 'sign-up', args.email)
    seeder = AccountSeeder(server, codes, args.email, args.password)
    seed = seeder.seed()

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(seed.as_json())
    print(f'seeded {seed.email} in {seed.org_display_name} ({seed.org_id})')


if __name__ == '__main__':
    main()
