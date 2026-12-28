"""Access-log hygiene (ISO 27001 A.8.15 / A.8.12).

Media URLs carry short-lived tokens in the query string (?mt=...). Uvicorn's access log would
otherwise write them to disk, so the query string is stripped while the access record is kept.
"""
import logging


class StripQueryStringFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        # uvicorn.access args: (client_addr, method, full_path, http_version, status_code)
        if isinstance(args, tuple) and len(args) >= 3 and isinstance(args[2], str) and "?" in args[2]:
            record.args = args[:2] + (args[2].split("?", 1)[0],) + args[3:]
        return True


def access_log_config() -> dict:
    """Uvicorn's default logging config plus the query-stripping filter on the access logger."""
    from uvicorn.config import LOGGING_CONFIG
    import copy

    config = copy.deepcopy(LOGGING_CONFIG)
    config.setdefault("filters", {})["strip_query"] = {"()": "app.log_filters.StripQueryStringFilter"}
    config["handlers"]["access"].setdefault("filters", []).append("strip_query")
    return config
