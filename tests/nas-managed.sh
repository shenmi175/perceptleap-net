# Same invitation, approved mapping, and Docker claim as the managed server lab.
# The gateway remains on its separate network. The temporary TLS endpoint
# stands in for the site's reverse proxy on the simulated controller.
source tests/fleet-setup.sh
if [[ $hold -ge 60000 ]];then echo 'Use the separate NAS lab for long renewals.';exit 2;fi
if [[ ${ISLET_TRIAL_NAS:-0} == 1 ]];then
 package="$trial/agent-${image##*:}/IsletLink-Agent-linux-amd64.tar.gz"
 tar -xOzf "$package" ./compose.server.yaml > "$work/server.template"
 cmp "$work/server.template" docker/agent/compose.server.yaml
 prepare_claim "$work/server.template"
else
 prepare_claim
fi
mapping=443=islet-gateway:8443
docker run --rm --network none -v "$work/server:/keys" "$base" chown 65532:65532 /keys
claim nas "$mapping" <"$work/invite" >"$work/claim.log"
docker run --rm --network none -v "$work/server:/keys" "$base" chown "$(id -u):$(id -g)" /keys
docker run -d "${common[@]}" --name "$name-server" --cap-drop ALL --read-only \
 --security-opt=no-new-privileges:true --tmpfs /tmp -v "$name-server-state:/state" \
 -v "$work/server:/credentials:ro" -v "$work/fleet.py:/opt/islet/fleet.py:ro" \
 -e NODE_NAME=nas -e CONTROL_URL="$url" -e ROLE=server -e TCP_SERVICES="$mapping" "$image" >/dev/null
