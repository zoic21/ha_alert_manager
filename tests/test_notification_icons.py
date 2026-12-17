"""Native notification icon presentation regression tests."""

from __future__ import annotations

import asyncio

import pytest

from custom_components.alert_manager.alert_appearance import ALERT_ICONS
from custom_components.alert_manager.notification_runtime import (
    NotificationRuntime,
    _NotificationItem,
)
from custom_components.alert_manager.notifications import NotificationManager
from custom_components.alert_manager.packs import PACKS_BY_ID


@pytest.fixture
def mobile(hass, config_entry, registry_entry):
    """Provide Companion and generic notification targets."""
    entry = config_entry(hass, "mobile_app")
    entry.data = {"device_name": "Phone"}
    registry_entry(
        hass,
        "notify.phone",
        platform="mobile_app",
        config_entry_id=entry.entry_id,
    )

    async def send(_call):
        pass

    hass.services.async_register("notify", "mobile_app_phone", send)
    hass.services.async_register("notify", "send_message", send)
    return NotificationManager(
        hass, lambda: [{"id": "profile", "targets": ["notify.phone"]}]
    )


@pytest.mark.parametrize(
    ("kind", "icon", "emoji", "color"),
    [
        ("started", "mdi:alert-circle", "🚨", "#F44336"),
        ("reminder", "mdi:bell-ring", "🔔", "#FF9800"),
        ("resolved", "mdi:check-circle", "✅", "#4CAF50"),
        ("started_resolved", "mdi:check-circle", "✅", "#2196F3"),
        ("neutral", "mdi:information", "\u2139\ufe0f", "#2196F3"),
    ],
)
def test_native_icon_for_mobile_and_emoji_fallback(
    hass, mobile, kind, icon, emoji, color
) -> None:
    """Use native Companion icons while generic targets retain title emojis."""
    result = asyncio.run(
        mobile.async_send(
            targets=["notify.phone", "notify.generic"],
            title="Title",
            message="Message",
            click_url="/alert-manager",
            kind=kind,
        )
    )

    assert result["delivered_targets"] == ["notify.phone", "notify.generic"]
    calls = {call["service"]: call for call in hass.services.calls}
    assert calls["mobile_app_phone"]["data"] == {
        "title": "Title",
        "message": "Message",
        "data": {
            "url": "/alert-manager",
            "clickAction": "/alert-manager",
            "notification_icon": icon,
            "color": color,
            "notification_icon_color": (
                "#212121" if kind in ("reminder", "resolved") else "#FFFFFF"
            ),
        },
    }
    generic = calls["send_message"]
    assert generic["data"] == {"title": f"{emoji} Title", "message": "Message"}
    assert generic["target"] == {"entity_id": "notify.generic"}


def test_profile_test_uses_native_test_icon(hass, mobile) -> None:
    """The profile test uses the same mobile presentation without an emoji title."""
    result = asyncio.run(mobile.async_test_profile("profile"))

    assert result["delivered_targets"] == ["notify.phone"]
    call = hass.services.calls[0]
    assert call["data"]["title"] == "Alert Manager — Test notification"
    assert call["data"]["data"]["notification_icon"] == "mdi:bell-check"


def test_every_pack_has_a_native_icon():
    assert set(ALERT_ICONS) == set(PACKS_BY_ID) | {"rule", "coherence", "alert"}


@pytest.mark.parametrize(
    ("types", "kind", "icon", "color", "url"),
    [
        (["update_available"], "started", "update", "#2196F3", "/config"),
        (["update_available"] * 2, "started", "update", "#2196F3", "/config"),
        (["battery"] * 2, "started", "battery-low", "#FFC107", "/alert-manager"),
        (["rule"] * 2, "started", "format-list-checks", "#F44336", "/alert-manager"),
        (
            ["coherence"],
            "started",
            "check-network-outline",
            "#F44336",
            "/alert-manager?alert=0",
        ),
        (
            ["battery", "update_available"],
            "started",
            "alert-circle",
            "#F44336",
            "/alert-manager",
        ),
        (["unknown"], "started", "alert-circle", "#F44336", "/alert-manager?alert=0"),
        (["update_available"], "reminder", "bell-ring", "#FF9800", "/config"),
        (["update_available"], "resolved", "check-circle", "#4CAF50", "/config"),
        (
            ["battery"],
            "started_resolved",
            "check-circle",
            "#2196F3",
            "/alert-manager/history",
        ),
    ],
)
def test_batch_appearance_and_link(hass, entry, mobile, types, kind, icon, color, url):
    """Group by type for display without splitting deliveries or changing links."""
    runtime = NotificationRuntime(hass, entry, lambda: {}, lambda: {}, mobile)
    items = [
        _NotificationItem.from_event(
            {"id": str(index), "type": alert_type, "entity_id": f"sensor.test_{index}"}
        )
        for index, alert_type in enumerate(types)
    ]
    profile = {"id": "profile", "targets": ["notify.phone"]}
    asyncio.run(runtime._async_deliver_batch(profile, kind, items))

    (call,) = hass.services.calls
    data = call["data"]["data"]
    assert data["notification_icon"] == f"mdi:{icon}"
    assert data["color"] == color
    assert data["url"] == data["clickAction"] == url
    if color == "#FFC107":
        assert data["notification_icon_color"] == "#212121"


def test_informative_exception_is_separate_before_icon_selection(hass, entry, mobile):
    runtime = NotificationRuntime(hass, entry, lambda: {}, lambda: {}, mobile)
    update = _NotificationItem.from_event(
        {"id": "u", "type": "update_available", "entity_id": "update.app"}
    )
    battery = _NotificationItem.from_event(
        {"id": "b", "type": "battery", "entity_id": "sensor.battery"}
    )
    battery.presentation = "neutral"
    profile = {"id": "profile", "targets": ["notify.phone"]}
    asyncio.run(runtime._async_deliver_batch(profile, "started", [update, battery]))
    standard, info = (call["data"]["data"] for call in hass.services.calls)
    assert standard["notification_icon"] == "mdi:update"
    assert standard["url"] == "/config"
    assert info["notification_icon"] == "mdi:information"
    assert info["color"] == "#2196F3"
    assert info["url"] == "/alert-manager?alert=b"
