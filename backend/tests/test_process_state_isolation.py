from core import group_auth_helper
from main import app
from utils import cache_manager


class _FakeCacheManager:
    def __init__(self):
        self.values = {"leaked": "value"}
        self.clear_calls = 0

    def clear(self):
        self.clear_calls += 1
        self.values.clear()


def test_process_state_isolation_restores_only_safe_completed_state(
    monkeypatch,
    backend_process_state_isolation_context,
):
    original_overrides = app.dependency_overrides
    original_override_contents = dict(original_overrides)
    fake_cache_manager = _FakeCacheManager()
    monkeypatch.setattr(cache_manager, "_cache_manager", fake_cache_manager)

    group_key = ("isolation@example.com", "isolation-group", False)

    with backend_process_state_isolation_context():
        app.dependency_overrides = {object(): object()}
        group_auth_helper._group_membership_cache[group_key] = (True, 0.0)

    assert app.dependency_overrides is original_overrides
    assert app.dependency_overrides == original_override_contents
    assert group_key not in group_auth_helper._group_membership_cache
    assert fake_cache_manager.values == {}
    assert fake_cache_manager.clear_calls == 1


def test_process_state_isolation_does_not_create_cache_manager(
    monkeypatch,
    backend_process_state_isolation_context,
):
    monkeypatch.setattr(cache_manager, "_cache_manager", None)

    with backend_process_state_isolation_context():
        pass

    assert cache_manager._cache_manager is None
