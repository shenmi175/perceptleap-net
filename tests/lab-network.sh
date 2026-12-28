# Docker's defaults may be exhausted on a busy development host. Operators
# can supply an unused private /24 prefix after checking local routes.
lab_network(){
  local network=$1 offset=${2:-0} prefix=${ISLET_LAB_PREFIX:-}
  local -a extra=()
  if [[ -n "$prefix" ]]; then
    [[ $prefix =~ ^10\.[0-9]{1,3}\.[0-9]{1,3}$ && $offset =~ ^(0|16|32)$ ]] || return 2
    extra=(--subnet "$prefix.$offset/28")
  fi
  docker network create --internal "${extra[@]}" "$network" >/dev/null
}
