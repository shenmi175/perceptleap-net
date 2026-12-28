# This repeated test runs on a disposable gateway with one authorized owner.
# The business port and the monitor's last sample are separate observations.
[[ $managed == 0 && $path_checks == 1 && $hold -ge 600 && $hold -lt 60000 ]]
elapsed_ms(){
 python3 -c 'import sys;print(round(1000*(float(sys.argv[1])-float(sys.argv[2]))))' "$EPOCHREALTIME" "$started"
}
observe_deny(){
 local response
 for _ in {1..12};do
  if response=$(probe_nas owner deny 2>/dev/null) && [[ $response == 'Private IPv4 + IPv6 denied' ]];then
   echo "Withdrawal $round both paths denied by $(elapsed_ms) ms"
   return
  fi
  sleep 0.5
 done
 return 1
}
observe_retirement(){
 wait_path_withdrawn || return 1
 echo "Withdrawal $round local list clear by $(elapsed_ms) ms"
}
for round in {1..5};do
 path_info active
 policy_nas ''
 started=$EPOCHREALTIME
 observe_deny & deny_pid=$!
 observe_retirement & list_pid=$!
 result=0
 wait "$deny_pid" || result=1
 wait "$list_pid" || result=1
 [[ $result == 0 ]]
 path_info withdrawn
 if [[ $round == 1 ]];then
  # Keep the switch on through one full probe interval after withdrawal.
  before=$(keepalive status)
  sleep 52
  [[ $(keepalive status) == "$before" ]]
  echo "No further probes for withdrawn path"
 fi
 probe_nas owner deny
 policy_nas "$allow"
 sleep 8
 probe_nas owner read
 sleep 8
 path_info active
done
echo WITHDRAWAL_TIMING_OK
