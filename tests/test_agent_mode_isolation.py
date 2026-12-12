import json
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TRADING_TOOLS = {
    "get_portfolio_state",
    "analyze_market_structure",
    "execute_managed_order",
    "manage_open_position",
    "trading_health",
    "trading_mode_status",
}


def node(script: str) -> str:
    result = subprocess.run(
        ["node", "-e", script],
        cwd=ROOT,
        capture_output=True,
        text=True,
        timeout=30,
    )
    if result.returncode != 0:
        raise AssertionError(f"node failed ({result.returncode}):\n{result.stdout}\n{result.stderr}")
    return result.stdout.strip()


class AgentModeIsolationTests(unittest.TestCase):
    def test_default_coding_mode_has_no_trading_tools_or_prompt(self):
        script = """
        const tools = require('./agent/modern_tools');
        const prompt = require('./agent/system_prompt').buildSystemPrompt({ role: 'builder' });
        console.log(JSON.stringify({
          trading: tools.allTools().map((tool) => tool.name).filter((name) => %s.includes(name)),
          prompt: /TRADING AGENT MODE|get_portfolio_state|analyze_market_structure/i.test(prompt),
          loaded: require('./extensions/trading_agent').isLoaded(),
        }));
        """ % json.dumps(sorted(TRADING_TOOLS))
        result = json.loads(node(script))
        self.assertEqual(result["trading"], [])
        self.assertFalse(result["prompt"])
        self.assertFalse(result["loaded"])

    def test_trading_mode_loads_tools_skill_and_prompt_dynamically(self):
        script = """
        const extension = require('./extensions/trading_agent');
        extension.mode.enable();
        const tools = require('./agent/modern_tools');
        const skills = require('./agent/skills');
        const names = tools.allTools().map((tool) => tool.name);
        const prompt = require('./extensions/trading_agent/prompt').TRADING_ENGINE;
        console.log(JSON.stringify({
          trading: %s.filter((name) => names.includes(name)),
          skill: skills.list().some((item) => item.name === 'mt5-quantitative-analyst'),
          prompt: /TRADING AGENT MODE/.test(prompt),
          loaded: extension.isLoaded(),
        }));
        """ % json.dumps(sorted(TRADING_TOOLS))
        result = json.loads(node(script))
        self.assertEqual(result["trading"], sorted(TRADING_TOOLS))
        self.assertTrue(result["skill"])
        self.assertTrue(result["prompt"])
        self.assertTrue(result["loaded"])

    def test_all_toolsets_do_not_bypass_trading_mode(self):
        script = """
        const extension = require('./extensions/trading_agent');
        extension.mode.enable();
        extension.mode.disable();
        const tools = require('./agent/modern_tools');
        tools.execute('trading_mode_status', {}, { toolsets: 'all' }).then(
          () => { console.log('unexpected-success'); process.exit(1); },
          () => console.log('blocked'),
        );
        """
        self.assertEqual(node(script), 'blocked')

    def test_switching_back_to_coding_unregisters_trading_tools(self):
        script = """
        const extension = require('./extensions/trading_agent');
        extension.mode.enable();
        extension.mode.disable();
        extension.unload();
        const tools = require('./agent/modern_tools');
        const skills = require('./agent/skills');
        const names = tools.allTools().map((tool) => tool.name);
        console.log(JSON.stringify({
          trading: %s.filter((name) => names.includes(name)),
          skill: skills.list().some((item) => item.name === 'mt5-quantitative-analyst'),
          loaded: extension.isLoaded(),
        }));
        """ % json.dumps(sorted(TRADING_TOOLS))
        result = json.loads(node(script))
        self.assertEqual(result["trading"], [])
        self.assertFalse(result["skill"])
        self.assertFalse(result["loaded"])

    def test_python_entrypoint_defaults_to_coding_without_importing_trading(self):
        script = """
import sys
import main
assert main.main([]) == 0
assert not any(name.startswith('extensions.trading_agent') for name in sys.modules)
print('ok')
"""
        result = subprocess.run([sys.executable, "-c", script], cwd=ROOT, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("ok", result.stdout)


if __name__ == "__main__":
    unittest.main()
