Drop any `*.py` here. Each file is imported at startup and can register tools:

```python
from tools import tool

@tool("my_tool", "What it does.", {"arg": {"type": "string"}}, ["arg"])
def my_tool(arg: str):
    return "result text"
```

Sync functions run in a worker thread; `async def` is also fine.
Disable a tool without deleting it: add its name to `disabled_tools` in config.json.
