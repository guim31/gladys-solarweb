# Security policy

## Reporting a vulnerability

Please do **not** report a security problem in a public issue, pull request or
forum post.

Report it privately through GitHub instead: open the **Security** tab of this
repository, then **Report a vulnerability**.

No such button? Private reporting is not enabled yet: open an issue that only
asks the maintainers for a private contact, without any detail of the problem,
and send the report there.

Include, when you can:

- the version of the integration and of Gladys;
- what an attacker can do, and the steps to reproduce it;
- the log lines that help (remove tokens, passwords and addresses first).

The fix ships as a new version of the integration, and the advisory is
published once users can update.

## Supported versions

Only the latest release receives security fixes: update the integration from
Gladys before reporting a problem.

## Scope

In scope: the code of this repository and the Docker image it publishes.

What the integration handles:

- the Solar.web Query API key (AccessKeyId and AccessKeyValue), stored by
  Gladys in the integration configuration (the value as a secret field). It
  is sent only to `https://swqapi.solarweb.com`, in the request headers, and
  never written to the logs;
- in `/data`, the list of PV systems followed (ID, name, time zone, Smart
  Meter, battery) and a short SHA-256 hash of the AccessKeyId, never the key;
- network: outgoing HTTPS to Solar.web only, nothing listens.

Out of scope: Gladys Assistant itself (see its
[security policy](https://github.com/GladysAssistant/Gladys/security/policy)),
and Solar.web and the Fronius devices the integration reads.
