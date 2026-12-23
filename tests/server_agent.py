from pathlib import Path
import sys
import unittest
from unittest.mock import patch
root = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(root/'docker/agent'),str(root/'access')]
import agent
from server import extend


class Server(unittest.TestCase):
    def setUp(self):
        self.env = dict(CONTROL_URL='https://net.test', NODE_NAME='lab-one', ROLE='server')
        self.config = agent.settings(dict(self.env, TCP_SERVICES='443=web:8443,2222=sshbox:22'))

    def test_mapping(self):
        self.assertEqual(agent.expected(self.config), {'443':{'TCPForward':'web:8443'}, '2222':{'TCPForward':'sshbox:22'}})
        self.assertEqual(agent.binding_for(self.config), agent.binding_for(agent.settings(self.env)))
        self.assertEqual(agent.expected(agent.settings(self.env)), {})
        self.assertEqual(self.config['tag'], 'tag:islet-server-lab-one')

    def test_unsafe(self):
        for raw in ['123=example.org:80','1=127.0.0.1:22','1=localhost:22','0=x:1','65536=x:443','1=web:65536','1=web:1,1=web:2','443=web:80,','22=agent:22','web:8080']:
            with self.assertRaises(ValueError, msg=raw):
                agent.routes(raw)

    def test_policy(self):
        base={'acls':[{'action':'accept','src':['autogroup:member'],'dst':['autogroup:self:*']}]}
        result=extend(base,'lab-one',['100.64.0.1','fd7a:115c:a1e0::1'],[2222,443])
        self.assertEqual(base['acls'],result['acls'][:-1])
        self.assertEqual(result['acls'][-1]['dst'], ['tag:islet-server-lab-one:443','tag:islet-server-lab-one:2222'])
        for old,source,port in [(base,'*',22),(base,'10.0.0.1',22),(base,'100.64.0.1',0),(result,'100.64.0.1',22)]:
            with self.assertRaises(ValueError):
                extend(old,'lab-one',[source],[port])

    def test_drift(self):
        for raw in ['{}','{"TCP":{"443":{"TCPForward":"web:8443"}}}','{"AllowFunnel":{"bad":true}}']:
            with patch.object(agent,'cli',return_value=raw):
                self.assertFalse(agent.serving(self.config))

    def test_policy_preserves_other_servers(self):
        old = extend({"acls":[]}, "east", ["100.64.0.5"], [443])
        new = extend(old, "west", ["100.64.0.6"], [9443])
        self.assertEqual(new["acls"][0], old["acls"][0])
        self.assertEqual(new["tagOwners"]["tag:islet-server-east"], [])
        self.assertNotIn("tag:islet-server-west", old["tagOwners"])

    def test_service_health_is_separate(self):
        own = {"Online":True, "Tags":[self.config["tag"]]}
        with patch.object(agent,"status",return_value={"BackendState":"Running","Self":own}), \
             patch.object(agent,"READY") as ready, patch.object(agent,"verify",return_value=True), \
             patch.object(agent,"serving",return_value=True), patch.object(agent,"probe",return_value={"tcp":"timeout"}), \
             patch("builtins.print"):
            ready.exists.return_value = True
            self.assertEqual(agent.report(self.config, False), 0)
            self.assertEqual(agent.report(self.config, True), 1)

    def test_backend_failure(self):
        with patch.object(agent.socket,'create_connection',side_effect=ConnectionRefusedError):
            self.assertEqual(agent.probe(('443',{'TCPForward':'web:8443'}))['tcp'],'refused')


if __name__=='__main__':
    unittest.main()
