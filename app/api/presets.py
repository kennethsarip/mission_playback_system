from flask import Blueprint

from presets import PRESETS

bp = Blueprint("presets", __name__)


@bp.get("/presets")
def list_presets():
    return {"presets": PRESETS}
