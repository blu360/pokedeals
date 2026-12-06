"""What the running app is connected to: the listing source (eBay or the sample file), the live feed, and the
TCGplayer condition-price reader. Kept in one object so the eBay keys can be changed from the page without a
restart: `reconnect` builds a new source and feed from the keys as they are now.
"""
from __future__ import annotations

import threading
from dataclasses import replace
from pathlib import Path
from typing import Any, Callable

from .condprices import TcgplayerConditions
from .config import Settings, _credential, detect_ebay_env
from .feed import Feed
from .pipeline import make_source


class Runtime:
    def __init__(self, settings: Settings, fixture: Path | None, conditions: TcgplayerConditions | None,
                 source_factory: Callable[[Settings, Path | None], tuple[Any, str]] = make_source,
                 feed_factory: Callable[..., Feed] = Feed):
        self.settings = settings
        self._make_source = source_factory
        self._make_feed = feed_factory
        self.fixture = fixture
        self.conditions = conditions
        self.source: Any
        self.mode: str
        self.feed: Feed | None
        self._lock = threading.Lock()
        self._build(settings)

    def _build(self, settings: Settings) -> None:
        self.settings = settings
        self.source, self.mode = self._make_source(settings, self.fixture)
        self.feed = (self._make_feed(settings, self.source, self.conditions)
                     if self.mode == "live" and settings.feed_enabled else None)

    def reconnect(self, start: bool = True) -> None:
        """Re-read the eBay keys (environment, keyring, file) and rebuild the source and the live feed."""
        with self._lock:
            client_id = _credential("EBAY_CLIENT_ID", "client_id")
            secret = _credential("EBAY_CLIENT_SECRET", "client_secret")
            fresh = replace(self.settings, ebay_client_id=client_id, ebay_client_secret=secret,
                            ebay_env=detect_ebay_env(client_id, secret))
            old = self.feed
            if old is not None:
                old.stop()
            self._build(fresh)
            if start and self.feed is not None:
                self.feed.start()
