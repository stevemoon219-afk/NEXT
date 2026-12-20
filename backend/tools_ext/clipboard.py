"""Example extension: drop a file like this into tools_ext/ to add tools."""
import subprocess
from tools import tool


@tool("clipboard_read", "Read the current text on the macOS clipboard.")
def clipboard_read():
    return subprocess.run(["pbpaste"], capture_output=True, text=True, timeout=5).stdout[:6000] or "(clipboard empty)"


@tool("clipboard_write", "Put text on the macOS clipboard.",
      {"text": {"type": "string"}}, ["text"])
def clipboard_write(text: str):
    subprocess.run(["pbcopy"], input=text, text=True, timeout=5)
    return "Copied."
