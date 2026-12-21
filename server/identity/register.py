"""Create only the IsletLink provider in an existing Authentik deployment."""
from django.db import transaction
from django.utils.crypto import constant_time_compare
from authentik.core.models import Application, Group
from authentik.crypto.models import CertificateKeyPair
from authentik.flows.models import Flow
from authentik.policies.models import PolicyBinding
from authentik.providers.oauth2.models import OAuth2Provider, ScopeMapping

client = "perceptleap-net"
callbacks = [dict(matching_mode="strict", redirect_uri_type="authorization",
                  url="https://net.example.com" + path)
             for path in ("/oidc/callback", "/_islet/devices/callback")]
if len(secret) < 32 or not secret.isascii() or not secret.isprintable():
    raise ValueError("Supply the dedicated OIDC client secret via stdin")

with transaction.atomic():
    provider = OAuth2Provider.objects.select_for_update().filter(client_id=client).first()
    if provider:
        if (not constant_time_compare(provider.client_secret, secret)
                or provider.client_type != "confidential"
                or len(provider._redirect_uris) != 2
                or not all(uri in provider._redirect_uris for uri in callbacks)
                or not Application.objects.filter(slug=client, provider=provider).exists()):
            raise RuntimeError("Existing application differs. Review it without replacing credentials.")
        print("Existing IsletLink provider retained. Review group access in Authentik.")
    else:
        if Application.objects.filter(slug=client).exists():
            raise RuntimeError("Application slug already in use")
        scopes = ScopeMapping.objects.filter(managed__in=[
            "goauthentik.io/providers/oauth2/scope-openid",
            "goauthentik.io/providers/oauth2/scope-profile"])
        if scopes.count() != 2:
            raise RuntimeError("Missing default OIDC scope mappings")
        group, _ = Group.objects.get_or_create(name="net-users")
        provider = OAuth2Provider.objects.create(
            name="IsletLink", client_id=client, client_secret=secret,
            client_type="confidential", grant_types=["authorization_code"],
            authorization_flow=Flow.objects.get(slug="default-provider-authorization-explicit-consent"),
            invalidation_flow=Flow.objects.get(slug="default-provider-invalidation-flow"),
            signing_key=CertificateKeyPair.objects.get(name="authentik Self-signed Certificate"),
            _redirect_uris=callbacks)
        provider.property_mappings.set(scopes)
        app = Application.objects.create(slug=client, name="IsletLink", provider=provider)
        PolicyBinding.objects.create(target=app, group=group, order=0)
        print("IsletLink provider created. Check membership of net-users before use.")
