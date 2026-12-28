"""Small Home Assistant 2026.8 test doubles for isolated custom-component tests."""

from __future__ import annotations

import asyncio
import json
import re
import sys
import unicodedata
from collections import defaultdict
from contextlib import suppress
from datetime import UTC, date, datetime, time
from enum import Enum, StrEnum
from pathlib import Path
from types import ModuleType, SimpleNamespace
from uuid import UUID

import pytest

ROOT = Path(__file__).parents[1]


def _module(name: str, *, package: bool = False) -> ModuleType:
    module = ModuleType(name)
    if package:
        module.__path__ = []
    sys.modules[name] = module
    return module


# Bypass the integration __init__ when importing individual test subjects.
custom_components = _module("custom_components", package=True)
custom_components.__path__ = [str(ROOT / "custom_components")]
alert_manager_package = _module("custom_components.alert_manager", package=True)
alert_manager_package.__path__ = [str(ROOT / "custom_components" / "alert_manager")]

homeassistant = _module("homeassistant", package=True)
components = _module("homeassistant.components", package=True)
helpers = _module("homeassistant.helpers", package=True)
util = _module("homeassistant.util", package=True)
util.slugify = lambda text: re.sub(
    r"[^a-z0-9_]+",
    "_",
    unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower(),
).strip("_")

frontend_component = _module("homeassistant.components.frontend")
frontend_component.async_remove_panel = lambda *_args, **_kwargs: None
panel_custom_component = _module("homeassistant.components.panel_custom")


async def _async_register_panel(*_args, **_kwargs):
    return None


panel_custom_component.async_register_panel = _async_register_panel
components.frontend = frontend_component
components.panel_custom = panel_custom_component
http_component = _module("homeassistant.components.http")
http_component.StaticPathConfig = lambda *args, **kwargs: (args, kwargs)
typing_helper = _module("homeassistant.helpers.typing")
typing_helper.ConfigType = dict

automation_component = _module("homeassistant.components.automation")
automation_component.DATA_COMPONENT = "automation_component"
trace_component = _module("homeassistant.components.trace", package=True)
trace_const = _module("homeassistant.components.trace.const")
trace_const.DATA_TRACE = "trace"

const = _module("homeassistant.const")
const.__version__ = "2026.9.0"
const.EVENT_COMPONENT_LOADED = "component_loaded"

json_helper = _module("homeassistant.helpers.json")


class JSONEncoder(json.JSONEncoder):
    """Match HA's JSON encoder for state attributes used in isolated tests."""

    def default(self, value):
        if isinstance(value, (date, time)):
            return value.isoformat()
        if isinstance(value, set):
            return list(value)
        if hasattr(value, "as_dict"):
            return value.as_dict()
        return super().default(value)


def _ha_json_default(value):
    if isinstance(value, Path | UUID):
        return str(value)
    return JSONEncoder().default(value)


json_helper.JSONEncoder = JSONEncoder
json_helper.json_dumps = lambda value: json.dumps(value, default=_ha_json_default)
file_util = _module("homeassistant.util.file")


def write_utf8_file_atomic(filename, utf8_data, private=False, mode="w"):
    """Small stand-in for HA's durable file writer in isolated replacement tests."""
    path = Path(filename)
    temporary = path.with_suffix(path.suffix + ".tmp")
    if "b" in mode:
        temporary.write_bytes(utf8_data)
    else:
        temporary.write_text(utf8_data, encoding="utf-8")
    temporary.replace(path)


file_util.write_utf8_file_atomic = write_utf8_file_atomic

yaml_util = _module("homeassistant.util.yaml")


def _parse_yaml(content, secrets=None):
    import yaml

    return yaml.safe_load(content)


yaml_util.parse_yaml = _parse_yaml
yaml_util.Secrets = lambda path: path

entity_helper = _module("homeassistant.helpers.entity")
entity_helper.entity_sources = lambda hass: hass.data.setdefault("entity_info", {})


class Platform:
    BUTTON = "button"
    SENSOR = "sensor"
    SWITCH = "switch"


const.Platform = Platform
const.ATTR_DEVICE_CLASS = "device_class"
const.STATE_ON = "on"
const.STATE_OFF = "off"
const.ATTR_FRIENDLY_NAME = "friendly_name"
const.ATTR_UNIT_OF_MEASUREMENT = "unit_of_measurement"
const.EVENT_HOMEASSISTANT_STARTED = "homeassistant_started"
const.EVENT_STATE_CHANGED = "state_changed"
const.STATE_HOME = "home"
const.STATE_UNAVAILABLE = "unavailable"
const.STATE_UNKNOWN = "unknown"

hass_dict = _module("homeassistant.util.hass_dict")
hass_dict.HassKey = lambda value: value

core = _module("homeassistant.core")


class CoreState(StrEnum):
    not_running = "NOT_RUNNING"
    starting = "STARTING"
    running = "RUNNING"
    stopping = "STOPPING"
    final_write = "FINAL_WRITE"
    stopped = "STOPPED"


def callback(function):
    function._hass_callback = True
    return function


def valid_entity_id(value: str) -> bool:
    return bool(re.fullmatch(r"[a-z0-9_]+\.[a-z0-9_]+", value or ""))


class Event:
    def __init__(self, data=None):
        self.data = data or {}


class Context:
    def __init__(self, *, user_id=None):
        self.user_id = user_id


class ServiceCall:
    def __init__(self, data=None, *, context=None):
        self.data = data or {}
        self.context = context or Context()


class HassJob:
    def __init__(self, job, name=None):
        self.job = job
        self.name = name


class State:
    def __init__(
        self, entity_id: str, state: str, attributes=None, *, last_updated=None
    ):
        self.entity_id = entity_id
        self.state = state
        self.attributes = attributes or {}
        self.last_updated = last_updated or _clock["now"]
        self.last_changed = self.last_updated
        self.last_reported = self.last_updated


core.callback = callback
core.CoreState = CoreState
core.valid_entity_id = valid_entity_id
core.Context = Context
core.Event = Event
core.HassJob = HassJob
core.HomeAssistant = object
core.ServiceCall = ServiceCall
core.State = State

exceptions = _module("homeassistant.exceptions")


class ServiceValidationError(Exception):
    pass


class HomeAssistantError(Exception):
    pass


class WriteError(HomeAssistantError):
    pass


class SerializationError(HomeAssistantError):
    pass


file_util.WriteError = WriteError
_module("homeassistant.util.json").SerializationError = SerializationError


class TemplateError(Exception):
    pass


class ConfigEntryNotReady(HomeAssistantError):
    pass


exceptions.ConfigEntryNotReady = ConfigEntryNotReady
exceptions.ServiceValidationError = ServiceValidationError
exceptions.HomeAssistantError = HomeAssistantError
exceptions.TemplateError = TemplateError

config_entries = _module("homeassistant.config_entries")


class ConfigEntryState(Enum):
    LOADED = "loaded"
    NOT_LOADED = "not_loaded"
    SETUP_ERROR = "setup_error"
    SETUP_RETRY = "setup_retry"
    SETUP_IN_PROGRESS = "setup_in_progress"
    MIGRATION_ERROR = "migration_error"
    FAILED_UNLOAD = "failed_unload"
    UNLOAD_IN_PROGRESS = "unload_in_progress"


class ConfigEntryChange(StrEnum):
    ADDED = "added"
    REMOVED = "removed"
    UPDATED = "updated"


class ConfigEntry:
    _next_id = 0

    def __init__(
        self,
        *,
        domain="alert_manager",
        state=ConfigEntryState.LOADED,
        disabled_by=None,
        source="user",
    ):
        type(self)._next_id += 1
        self.entry_id = f"entry-{type(self)._next_id}"
        self.title = domain
        self.domain = domain
        self.state = state
        self.disabled_by = disabled_by
        self.source = source
        self.created_task_names = []
        self.created_task_eager_starts = []
        self._state_listeners = []

    def async_create_task(self, hass, coroutine, name=None, eager_start=True):
        self.created_task_names.append(name)
        self.created_task_eager_starts.append(eager_start)
        return asyncio.create_task(coroutine, name=name)

    def async_on_state_change(self, listener):
        self._state_listeners.append(listener)

        def remove():
            if listener in self._state_listeners:
                self._state_listeners.remove(listener)

        return remove

    def set_state(self, state):
        self.state = state
        for listener in tuple(self._state_listeners):
            listener()


class ConfigFlow:
    def __init_subclass__(cls, **kwargs):
        return super().__init_subclass__()


config_entries.ConfigEntry = ConfigEntry
config_entries.ConfigEntryChange = ConfigEntryChange
config_entries.ConfigEntryState = ConfigEntryState
config_entries.SIGNAL_CONFIG_ENTRY_CHANGED = "config_entry_changed"
config_entries.ConfigFlow = ConfigFlow
config_entries.ConfigFlowResult = dict
homeassistant.config_entries = config_entries

data_entry_flow = _module("homeassistant.data_entry_flow")
data_entry_flow.FlowResult = dict


class Registry:
    def __init__(self, kind: str):
        self.kind = kind
        self.entries = {}
        self.entities = self.entries
        self.devices = self.entries
        self.areas = self.entries
        self.deleted_entities = {}
        self.labels = {}
        self.saved = None
        self._store = SimpleNamespace(async_save=self._save)

    async def _save(self, data):
        from copy import deepcopy

        self.saved = deepcopy(data)

    def _data_to_save(self):
        return {"entries": self.entries, "labels": self.labels}

    def async_create(self, name, **kwargs):
        label = SimpleNamespace(label_id=util.slugify(name), name=name, **kwargs)
        self.labels[name] = label
        return label

    def async_update_entity(self, entity_id, **kwargs):
        item = self.entries[entity_id]
        for key, value in kwargs.items():
            setattr(item, key, value)
        return item

    def async_update_device(self, device_id, **kwargs):
        return self.async_update_entity(device_id, **kwargs)

    def async_get(self, item_id):
        return self.entries.get(item_id) or next(
            (
                item
                for item in self.entries.values()
                if getattr(item, "id", None) == item_id
            ),
            None,
        )

    def async_get_area(self, item_id):
        return self.entries.get(item_id)

    def async_list_areas(self):
        return self.entries.values()

    def async_list_floors(self):
        return self.entries.values()

    def async_list_labels(self):
        return self.labels.values()

    def async_get_label_by_name(self, name):
        return self.labels.get(name)

    def async_get_entity_id(self, domain, platform, unique_id):
        for item in self.entries.values():
            if (
                item.entity_id.partition(".")[0] == domain
                and item.platform == platform
                and getattr(item, "unique_id", None) == unique_id
            ):
                return item.entity_id
        return None

    def async_remove(self, item_id):
        self.entries.pop(item_id, None)


for name, event in (
    ("entity_registry", "entity_registry_updated"),
    ("device_registry", "device_registry_updated"),
    ("label_registry", "label_registry_updated"),
    ("area_registry", "area_registry_updated"),
    ("floor_registry", "floor_registry_updated"),
):
    module = _module(f"homeassistant.helpers.{name}")
    module.EVENT_ENTITY_REGISTRY_UPDATED = event
    module.EVENT_DEVICE_REGISTRY_UPDATED = event
    module.EVENT_LABEL_REGISTRY_UPDATED = event
    module.EVENT_AREA_REGISTRY_UPDATED = event
    module.async_get = lambda hass, registry=name: getattr(hass, registry)
    setattr(helpers, name, module)

device_registry = sys.modules["homeassistant.helpers.device_registry"]


class DeviceEntryType(StrEnum):
    SERVICE = "service"


device_registry.DeviceEntryType = DeviceEntryType
device_registry.DeviceInfo = lambda **kwargs: kwargs


def _effective_device_area_id(hass, device):
    if device.area_id is not None:
        return device.area_id
    parent = hass.device_registry.async_get(getattr(device, "parent_device_id", None))
    return parent.area_id if parent else None


device_registry.async_get_effective_area_id = _effective_device_area_id


def _entries_for_device(registry, device_id, include_disabled_entities=False):
    return [
        item
        for item in registry.entities.values()
        if getattr(item, "device_id", None) == device_id
        and (include_disabled_entities or not item.disabled_by)
    ]


sys.modules[
    "homeassistant.helpers.entity_registry"
].async_entries_for_device = _entries_for_device
sys.modules["homeassistant.helpers.entity_registry"].async_get_full_entity_name = (
    lambda _hass, entry: (
        getattr(entry, "name", None) or getattr(entry, "original_name", None) or ""
    )
)

dispatcher = _module("homeassistant.helpers.dispatcher")


def async_dispatcher_send(hass, signal, *args):
    for listener in tuple(hass.dispatchers[signal]):
        listener(*args)


def async_dispatcher_connect(hass, signal, listener):
    hass.dispatchers[signal].append(listener)

    def remove():
        hass.dispatchers[signal].remove(listener)

    return remove


dispatcher.async_dispatcher_send = async_dispatcher_send
dispatcher.async_dispatcher_connect = async_dispatcher_connect

issue_registry = _module("homeassistant.helpers.issue_registry")
issue_registry.EVENT_REPAIRS_ISSUE_REGISTRY_UPDATED = "repairs_issue_registry_updated"
issue_registry.IssueSeverity = SimpleNamespace(
    CRITICAL="critical", ERROR="error", WARNING="warning"
)
issue_registry.async_get = lambda hass: hass.issues
system_state = _module("homeassistant.helpers.system_state")
system_state.async_get = lambda hass: hass.system_state
system_state.async_subscribe = lambda hass, listener: async_dispatcher_connect(
    hass, "system_state_updated", listener
)
backup_component = _module("homeassistant.components.backup")
backup_component.async_get_manager = lambda hass: hass.backup_manager

event_helper = _module("homeassistant.helpers.event")


def async_track_point_in_utc_time(hass, action, point):
    item = {"action": action, "point": point, "cancelled": False}
    hass.timers.append(item)

    def cancel():
        item["cancelled"] = True

    return cancel


def async_track_time_change(hass, action, *, hour, minute, second):
    item = {
        "action": action,
        "hour": hour,
        "minute": minute,
        "second": second,
        "cancelled": False,
    }
    hass.timers.append(item)

    def cancel():
        item["cancelled"] = True

    return cancel


def async_track_time_interval(hass, action, interval):
    item = {"action": action, "interval": interval, "cancelled": False}
    hass.intervals = getattr(hass, "intervals", [])
    hass.intervals.append(item)

    def cancel():
        item["cancelled"] = True

    return cancel


event_helper.async_track_time_interval = async_track_time_interval
event_helper.async_track_point_in_utc_time = async_track_point_in_utc_time
event_helper.async_track_time_change = async_track_time_change

template_helper = _module("homeassistant.helpers.template")


class RenderInfo:
    def __init__(self, result, entities):
        self._result = result
        self.entities = frozenset(entities)

    def result(self):
        return self._result

    def filter(self, entity_id):
        return entity_id in self.entities


class Template:
    def __init__(self, template, hass):
        self.template = template.strip()
        self.is_static = not any(marker in template for marker in ("{{", "{%", "{#"))
        self.hass = hass
        self._compiled = None

    def ensure_valid(self):
        if (
            self.template.count("{{") != self.template.count("}}")
            or "{% if %}" in self.template
        ):
            raise TemplateError("invalid template syntax")
        self._compiled = self.template

    def async_render_to_info(self, variables=None):
        if self._compiled is None:
            self.ensure_valid()
        variables = dict(variables or {})

        def states(entity_id):
            state = self.hass.states.get(entity_id)
            return state.state if state is not None else "unknown"

        def is_state(entity_id, value):
            return states(entity_id) == value

        entities = set(
            re.findall(
                r"(?:states|is_state)\(\s*['\"]([a-z0-9_]+\.[a-z0-9_]+)['\"]",
                self.template,
            )
        )
        expression = self.template.strip()
        is_state_match = re.fullmatch(
            r"{{\s*is_state\(\s*['\"]([^'\"]+)['\"]\s*,\s*['\"]([^'\"]+)['\"]\s*\)\s*}}",
            expression,
        )
        if is_state_match:
            result = str(is_state(*is_state_match.groups())).lower()
        elif expression in ("{{ true }}", "true", "True"):
            result = "true"
        elif expression in ("{{ false }}", "false", "False"):
            result = "false"
        else:
            result = expression
            result = re.sub(
                r"{{\s*states\(\s*['\"]([^'\"]+)['\"]\s*\)\s*}}",
                lambda match: states(match.group(1)),
                result,
            )
            replacements = {
                "entity_id": variables.get("entity_id", ""),
                "value": variables.get("value", ""),
                "state.state": getattr(variables.get("state"), "state", ""),
            }
            for name, value in replacements.items():
                result = re.sub(
                    rf"{{{{\s*{re.escape(name)}\s*}}}}",
                    str(value),
                    result,
                )
        return RenderInfo(result, entities)


template_helper.Template = Template

storage = _module("homeassistant.helpers.storage")


class Store:
    def __class_getitem__(cls, _item):
        return cls

    def __init__(self, hass, version, key, **kwargs):
        self.hass = hass
        self.key = key
        self.options = kwargs
        self.hass.store_options[key] = kwargs
        self.delayed_save = None

    async def async_load(self):
        return self.hass.stores.get(self.key)

    async def async_save(self, data):
        self.delayed_save = None
        # Native Store logs these failures and returns normally.
        with suppress(WriteError, SerializationError):
            await self._async_write_data({"data": data})

    async def _async_write_data(self, data):
        self.hass.store_save_count += 1
        self.hass.stores[self.key] = data["data"]

    def async_delay_save(self, data_func, delay=0):
        self.delayed_save = (data_func, delay)


storage.Store = Store

translation = _module("homeassistant.helpers.translation")


async def async_get_translations(hass, language, category, integrations=None):
    translation_file = (
        ROOT
        / "custom_components"
        / "alert_manager"
        / "translations"
        / f"{language}.json"
    )
    catalog = __import__("json").loads(translation_file.read_text())
    result = {}

    def flatten(value, prefix):
        for key, item in value.items():
            path = f"{prefix}.{key}"
            if isinstance(item, dict):
                flatten(item, path)
            else:
                result[path] = item

    flatten(catalog[category], f"component.alert_manager.{category}")
    return result


translation.async_get_translations = async_get_translations

config_validation = _module("homeassistant.helpers.config_validation")
config_validation.string = lambda value: str(value)

dt_module = _module("homeassistant.util.dt")
_clock = {"now": datetime(2026, 8, 24, 12, 0, tzinfo=UTC)}
dt_module.now = lambda: _clock["now"]
dt_module.utcnow = lambda: _clock["now"].astimezone(UTC)
util.dt = dt_module

async_module = _module("homeassistant.util.async_")
async_module.create_eager_task = lambda coro, **kwargs: asyncio.Task(
    coro,
    loop=asyncio.get_running_loop(),
    eager_start=True,
    **kwargs,
)

sensor_module = _module("homeassistant.components.sensor")


class SensorEntity:
    def __init__(self):
        self._removers = []
        self.writes = 0

    def async_on_remove(self, callback_):
        if not hasattr(self, "_removers"):
            self._removers = []
        self._removers.append(callback_)

    def async_write_ha_state(self):
        self.writes = getattr(self, "writes", 0) + 1


sensor_module.SensorEntity = SensorEntity

button_module = _module("homeassistant.components.button")


class ButtonEntity(SensorEntity):
    pass


button_module.ButtonEntity = ButtonEntity

switch_module = _module("homeassistant.components.switch")


class SwitchEntity(SensorEntity):
    pass


switch_module.SwitchEntity = SwitchEntity

persistent_notification = _module("homeassistant.components.persistent_notification")


def async_create_notification(hass, message, *, title=None, notification_id=None):
    hass.notifications[notification_id] = {"message": message, "title": title}


def async_dismiss_notification(hass, notification_id):
    hass.notifications.pop(notification_id, None)


persistent_notification.async_create = async_create_notification
persistent_notification.async_dismiss = async_dismiss_notification

notify_module = _module("homeassistant.components.notify")
notify_module.ATTR_MESSAGE = "message"
notify_module.ATTR_TITLE = "title"
notify_module.DOMAIN = "notify"
notify_module.SERVICE_SEND_MESSAGE = "send_message"

entity_platform = _module("homeassistant.helpers.entity_platform")
entity_platform.AddConfigEntryEntitiesCallback = object

websocket_api = _module("homeassistant.components.websocket_api")
components.websocket_api = websocket_api
websocket_api.ActiveConnection = object


def websocket_command(schema):
    def decorate(function):
        function._ws_schema = schema
        return function

    return decorate


def async_response(function):
    return function


def require_admin(function):
    async def wrapped(hass, connection, msg):
        if not connection.user.is_admin:
            connection.send_error(msg["id"], "unauthorized", "Unauthorized")
            return None
        return await function(hass, connection, msg)

    return wrapped


websocket_api.websocket_command = websocket_command
websocket_api.async_response = async_response
websocket_api.require_admin = require_admin
websocket_api.async_register_command = lambda hass, command: hass.commands.append(
    command
)


class FakeBus:
    def __init__(self):
        self.listeners = defaultdict(list)
        self.fired = []

    def async_listen(self, event_type, listener):
        self.listeners[event_type].append(listener)

        def remove():
            if listener in self.listeners[event_type]:
                self.listeners[event_type].remove(listener)

        return remove

    def async_listen_once(self, event_type, listener):
        return self.async_listen(event_type, listener)

    def async_fire(self, event_type, data=None):
        self.fired.append((event_type, data or {}))


class FakeStates:
    def __init__(self):
        self.data = {}

    def get(self, entity_id):
        return self.data.get(entity_id)

    def async_all(self):
        return list(self.data.values())

    def async_entity_ids(self):
        return list(self.data)

    def set(self, entity_id, state, attributes=None, *, last_updated=None):
        self.data[entity_id] = State(
            entity_id,
            state,
            attributes,
            last_updated=last_updated,
        )
        return self.data[entity_id]


class FakeServices:
    def __init__(self):
        self.handlers = {}
        self.calls = []

    def async_register(self, domain, service, handler, schema=None):
        self.handlers[(domain, service)] = (handler, schema)

    def async_remove(self, domain, service):
        self.handlers.pop((domain, service), None)

    def async_services(self):
        services = defaultdict(dict)
        for (domain, name), handler in self.handlers.items():
            services[domain][name] = handler
        return services

    def has_service(self, domain, service):
        return (domain, service) in self.handlers

    async def async_call(
        self,
        domain,
        service,
        data,
        *,
        blocking=False,
        context=None,
        target=None,
    ):
        self.calls.append(
            {
                "domain": domain,
                "service": service,
                "data": data,
                "blocking": blocking,
                "target": target,
            }
        )
        handler, schema = self.handlers[(domain, service)]
        validated = schema(data) if schema is not None else data
        await handler(ServiceCall(validated, context=context))


class FakeAuth:
    def __init__(self):
        self.users = {}

    async def async_get_user(self, user_id):
        return self.users.get(user_id)


class FakeHass:
    def __init__(self):
        self.state = CoreState.running
        self.bus = FakeBus()
        self.states = FakeStates()
        self.data = {}
        self.stores = {}
        self.store_options = {}
        self.store_save_count = 0
        self.timers = []
        self.dispatchers = defaultdict(list)
        self.commands = []
        self.notifications = {}
        self.shutdown_jobs = []
        self.config = SimpleNamespace(language="fr", components=set())
        self.issues = SimpleNamespace(issues={})
        self.issues.async_get_issue = lambda domain, issue_id: self.issues.issues.get(
            (domain, issue_id)
        )
        self.system_state = SimpleNamespace(
            home_assistant_restart_required=False,
            home_assistant_restart_dismissed=False,
            host_reboot_required=False,
            host_reboot_dismissed=False,
        )
        self.services = FakeServices()
        self.auth = FakeAuth()
        self.config_entries = FakeConfigEntries()
        self.entity_registry = Registry("entity")
        self.device_registry = Registry("device")
        self.label_registry = Registry("label")
        self.area_registry = Registry("area")
        self.floor_registry = Registry("floor")

    @property
    def is_running(self):
        return self.state in (CoreState.starting, CoreState.running)

    def async_create_task(self, coroutine, name=None, eager_start=True):
        return asyncio.create_task(coroutine, name=name)

    async def async_add_executor_job(self, target, *args):
        return await asyncio.to_thread(target, *args)

    def async_add_shutdown_job(self, hassjob, *args):
        item = (hassjob, args)
        self.shutdown_jobs.append(item)

        def remove():
            if item in self.shutdown_jobs:
                self.shutdown_jobs.remove(item)

        return remove


class FakeConfigEntries:
    def __init__(self):
        self.entries = []

    def add(self, entry):
        self.entries.append(entry)
        return entry

    def async_get_entry(self, entry_id):
        return next(
            (entry for entry in self.entries if entry.entry_id == entry_id), None
        )

    def async_entries(
        self,
        domain=None,
        include_ignore=True,
        include_disabled=True,
    ):
        return [
            entry
            for entry in self.entries
            if (domain is None or entry.domain == domain)
            and (include_ignore or entry.source != "ignore")
            and (include_disabled or entry.disabled_by is None)
        ]


@pytest.fixture
def hass():
    _clock["now"] = datetime(2026, 8, 24, 12, 0, tzinfo=UTC)
    return FakeHass()


@pytest.fixture
def entry():
    return ConfigEntry()


@pytest.fixture(params=["SafeLoader", "CSafeLoader"])
def coherence_yaml_loader(request, monkeypatch):
    """Exercise coherence and replacement behavior with either YAML parser."""
    import yaml

    from custom_components.alert_manager import coherence

    loader = getattr(yaml, request.param, None)
    if loader is None:
        pytest.skip("LibYAML is not available")
    monkeypatch.setattr(coherence, "_YAML_LOADER", loader)


@pytest.fixture
def config_entry():
    def create(
        hass,
        domain,
        *,
        state=ConfigEntryState.LOADED,
        disabled_by=None,
        source="user",
    ):
        return hass.config_entries.add(
            ConfigEntry(
                domain=domain,
                state=state,
                disabled_by=disabled_by,
                source=source,
            )
        )

    return create


@pytest.fixture
def set_now():
    def set_value(value):
        _clock["now"] = value

    return set_value


@pytest.fixture
def registry_entry():
    def create(
        hass,
        entity_id,
        *,
        platform="test",
        device_id=None,
        disabled_by=None,
        labels=None,
        area_id=None,
        unique_id=None,
        config_entry_id=None,
    ):
        item = SimpleNamespace(
            entity_id=entity_id,
            platform=platform,
            device_class=None,
            original_device_class=None,
            device_id=device_id,
            disabled_by=disabled_by,
            labels=set(labels or ()),
            area_id=area_id,
            unique_id=unique_id,
            config_entry_id=config_entry_id,
        )
        hass.entity_registry.entries[entity_id] = item
        return item

    return create


@pytest.fixture
def device_entry():
    def create(
        hass,
        device_id="a" * 32,
        *,
        disabled_by=None,
        labels=None,
        area_id=None,
        name="Device",
    ):
        item = SimpleNamespace(
            id=device_id,
            disabled_by=disabled_by,
            labels=set(labels or ()),
            area_id=area_id,
            name=name,
            name_by_user=None,
        )
        hass.device_registry.entries[device_id] = item
        return item

    return create
