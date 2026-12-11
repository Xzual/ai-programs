"""Fresh file-based global/local kill guards shared with the owner backend."""
import json
import os
from pathlib import Path
from config import CONFIG, CRYPTO_ROOT, RUNTIME_ROOT


def _workspace_data_dir():
    app_root = CRYPTO_ROOT.parent
    configured = os.getenv('EDITH_WORKSPACE_CONFIG_PATH')
    config = app_root / (configured or '.edith/workspace.json')
    try:
        settings = json.loads(config.read_text(encoding='utf-8'))
    except FileNotFoundError:
        if configured:
            raise
        return app_root / '.edith'
    root = settings['workspaceRoot']
    data = settings['dataPath']
    if not isinstance(root, str) or not root.strip() or not isinstance(data, str) or not data.strip():
        raise ValueError('Invalid workspace data directory configuration')
    return app_root / root / data


def _active(file):
    try:
        value = json.loads(file.read_text(encoding='utf-8'))
        return value.get('active') if isinstance(value, dict) and isinstance(value.get('active'), bool) else True
    except FileNotFoundError:
        return False
    except (OSError, ValueError):
        return True


def kill_reason():
    global_file = os.getenv('EDITH_CRYPTO_GLOBAL_KILL_SWITCH_PATH')
    local_file = os.getenv('EDITH_CRYPTO_LOCAL_KILL_SWITCH_PATH')
    # Node launchers supply both paths. A direct Python launch also honors
    # stop files in its original runtime directory and the web workspace.
    if not global_file or not local_file:
        try:
            workspace = _workspace_data_dir()
        except (OSError, ValueError, KeyError, TypeError):
            return 'global_kill_switch_active'
    if global_file:
        global_stops = {Path(global_file)}
    else:
        legacy = RUNTIME_ROOT.parent if RUNTIME_ROOT != CRYPTO_ROOT else CRYPTO_ROOT.parent / '.edith'
        global_stops = {workspace / 'kill-switch.json', legacy / 'kill-switch.json'}
    if local_file:
        local_stops = {Path(local_file)}
    else:
        managed = RUNTIME_ROOT if os.getenv('EDITH_CRYPTO_RUNTIME_DATA_DIR') else workspace / 'crypto'
        local_stops = {managed / 'kill-switch.json', RUNTIME_ROOT / 'kill-switch.json'}
    # The original Windows launcher stored these guards beside its in-tree ledger.
    if Path(CONFIG.DB_PATH) == CRYPTO_ROOT / 'data' / 'agent_memory.db':
        global_stops.add(CRYPTO_ROOT.parent / '.edith' / 'kill-switch.json')
        local_stops.add(CRYPTO_ROOT / 'kill-switch.json')
    if any(_active(file) for file in global_stops):
        return 'global_kill_switch_active'
    if any(_active(file) for file in local_stops):
        return 'crypto_kill_switch_active'
    return None
