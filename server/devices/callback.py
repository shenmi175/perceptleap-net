"""Run inside Authentik's ak shell after rendering site templates."""
from authentik.providers.oauth2.models import OAuth2Provider
from django.db import transaction

with transaction.atomic():
    provider = OAuth2Provider.objects.select_for_update().get(client_id="perceptleap-net")
    urls = list(provider._redirect_uris)
    def strict(path):
        return dict(matching_mode="strict", url="https://net.example.com"+path, redirect_uri_type="authorization")
    if strict("/oidc/callback") not in urls:
        raise RuntimeError("Unexpected Headscale provider")
    callback = strict("/_islet/devices/callback")
    if callback not in urls:
        provider._redirect_uris = urls + [callback]
        provider.save(update_fields=["_redirect_uris"])
print("ISLET strict callback ready")
