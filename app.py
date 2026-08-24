"""Serves the 14-day descriptive writing coach.

The app itself is one self-contained file (static/index.html) with no
network calls, so it also works by opening that file directly in a
browser — this server is just a convenience.
"""
from pathlib import Path

from flask import Flask, send_from_directory

STATIC = Path(__file__).parent / "static"

app = Flask(__name__, static_folder=None)


@app.route("/")
def index():
    return send_from_directory(STATIC, "index.html")


@app.route("/<path:filename>")
def asset(filename):
    return send_from_directory(STATIC, filename)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
