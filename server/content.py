import json

from .config import CONTENT


class Content:
    def __init__(self, path=CONTENT):
        self.units = {u["id"]: u for u in json.loads(path.read_text())["units"]}
        self.order = list(self.units)

    def sentences(self, unit_id, kind):
        return [s["id"] for s in self.units[unit_id]["sentences"] if s["kind"] == kind]

    def has(self, unit_id):
        return unit_id in self.units
