"""Run rendered file in Authentik ak shell with MODE=check (default), apply or rollback."""
from types import SimpleNamespace
from django.db import transaction
from authentik.providers.oauth2.models import OAuth2Provider
from authentik.flows.models import Flow, FlowStageBinding
from authentik.policies.models import PolicyBinding
from authentik.policies.expression.models import ExpressionPolicy
from authentik.policies.expression.evaluator import PolicyEvaluator
from authentik.stages.user_login.models import UserLoginStage

mode = globals().get("MODE", "check")
base = "https://net.example.com"
callback = base + "/_islet/devices/callback"
consent = f"""
params = request.context['flow_plan'].context.get('goauthentik.io/providers/oauth2/params')
return not params or params.redirect_uri != '{callback}' or 'consent' in params.prompt
"""


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def match(model, keys, fields):
    obj, _ = model.objects.get_or_create(**keys, defaults=fields)
    require(all(getattr(obj, k) == v for k, v in fields.items()), "Unexpected " + model.__name__)
    return obj


def values(obj, names):
    return {k: getattr(obj, k) for k in names.split()}


def copy_policies(src, dst):
    bindings = PolicyBinding.objects.filter(target=src)
    for rule in bindings:
        match(PolicyBinding, dict(target=dst, order=rule.order),
              values(rule, "expires enabled dry_run expiring policy group user negate timeout failure_result"))
    require(PolicyBinding.objects.filter(target=dst).count() == bindings.count(), "Policy drift")


def clone(source, slug, login):
    flow = match(Flow, dict(slug=slug), dict(name=slug, **values(source,
        "policy_engine_mode title layout designation background compatibility_mode denied_action authentication")))
    copy_policies(source, flow)
    bindings = FlowStageBinding.objects.filter(target=source)
    replaced = 0
    for binding in bindings:
        stage = binding.stage
        if login and stage.name == "default-authentication-login":
            original = UserLoginStage.objects.get(pk=stage.pk)
            stage = match(UserLoginStage, dict(name="isletlink-login"),
                          dict(session_duration="seconds=0", remember_me_offset="days=30",
                               **values(original, "network_binding geoip_binding terminate_other_sessions remember_device")))
            replaced += 1
        opts = values(binding, "policy_engine_mode evaluate_on_plan re_evaluate_policies invalid_response_action")
        if not login:
            require(stage.name == "default-provider-authorization-consent" and
                    not PolicyBinding.objects.filter(target=binding).exists(), "Unexpected consent rules")
            # Callback-specific results must never enter the per-user plan cache.
            opts.update(evaluate_on_plan=False, re_evaluate_policies=True)
        dest = match(FlowStageBinding, dict(target=flow, order=binding.order), dict(stage=stage, **opts))
        if login:
            copy_policies(binding, dest)
        else:
            policy = match(ExpressionPolicy, dict(name="isletlink-require-consent"), dict(expression=consent))
            match(PolicyBinding, dict(target=dest, order=0), dict(policy=policy, enabled=True,
                  negate=False, dry_run=False, failure_result=True, expiring=False))
            require(PolicyBinding.objects.filter(target=dest).count() == 1, "Unexpected consent policy")
    require(FlowStageBinding.objects.filter(target=flow).count() == bindings.count(), "Stage drift")
    require(replaced == 1 if login else bindings.count() == 1, "Unexpected flow")
    return flow


require(mode in ("check", "apply", "rollback"), "Invalid mode")
for uri, prompt, expected in [(callback, set(), False), (callback, {"none"}, False),
                              (callback, {"consent"}, True), (base + "/oidc/callback", set(), True),
                              (callback + "/other", set(), True), (None, set(), True)]:
    params = SimpleNamespace(redirect_uri=uri, prompt=prompt) if uri else None
    plan = SimpleNamespace(context={"goauthentik.io/providers/oauth2/params": params})
    evaluator = PolicyEvaluator()
    evaluator.set_policy_request(SimpleNamespace(context={"flow_plan": plan}, obj=None, http_request=None))
    require(evaluator.evaluate(consent).raw_result is expected, "Consent test failed")

with transaction.atomic():
    provider = OAuth2Provider.objects.select_for_update().get(client_id="perceptleap-net")
    require({(u["matching_mode"], u["url"]) for u in provider._redirect_uris} ==
            {("strict", callback), ("strict", base + "/oidc/callback")}, "Unexpected callbacks")
    default = Flow.objects.get(slug="default-provider-authorization-explicit-consent")
    current = (getattr(provider.authentication_flow, "slug", None), provider.authorization_flow.slug)
    dedicated = ("isletlink-authentication", "isletlink-authorization")
    require(current in [(None, default.slug), dedicated], "Provider has custom flows")
    if mode == "rollback":
        provider.authentication_flow = None
        provider.authorization_flow = default
    else:
        provider.authentication_flow = clone(Flow.objects.get(slug="default-authentication-flow"), dedicated[0], True)
        provider.authorization_flow = clone(default, dedicated[1], False)
    if mode == "check":
        transaction.set_rollback(True)
    else:
        provider.save(update_fields=["authentication_flow", "authorization_flow"])
print("ISLET", mode, "OK previous", current)
