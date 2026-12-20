"""Local Ollama HTTP client & health diagnostics for COMPASS Qwen3:4B Business Advisor."""

from __future__ import annotations

import re
from typing import Any

from django.conf import settings
import requests


class OllamaServiceError(RuntimeError):
    """Raised cleanly when local Ollama is disabled, unreachable, missing the model, or times out."""

    def __init__(self, message: str, status_code: int = 503, code: str = 'OLLAMA_UNAVAILABLE'):
        super().__init__(message)
        self.status_code = status_code
        self.code = code


_THINK_FULL_RE = re.compile(r'<think>.*?</think>\s*', re.DOTALL | re.IGNORECASE)
_THINK_ORPHAN_RE = re.compile(r'^.*?</think>\s*', re.DOTALL | re.IGNORECASE)


def sanitize_model_output(raw_text: str) -> str:
    """Strip any reasoning <think> blocks or orphaned </think> tags from Qwen3 output cleanly."""
    cleaned = _THINK_FULL_RE.sub('', raw_text or '').strip()
    if '</think>' in cleaned.lower():
        cleaned = _THINK_ORPHAN_RE.sub('', cleaned).strip()
    return cleaned


def _model_matches(configured_model: str, installed_names: list[str]) -> bool:
    target = configured_model.strip().lower()
    for name in installed_names:
        norm = name.strip().lower()
        if norm == target or (':' not in target and norm.startswith(f'{target}:')):
            return True
    return False


def check_ollama_status() -> dict[str, Any]:
    """Inspect whether AI Advisor is enabled, Ollama daemon responds, and configured Qwen model exists."""
    enabled = bool(getattr(settings, 'AI_ADVISOR_ENABLED', True))
    base_url = str(getattr(settings, 'OLLAMA_BASE_URL', 'http://127.0.0.1:11434')).rstrip('/')
    model_name = str(getattr(settings, 'OLLAMA_MODEL', 'qwen3:4b')).strip()
    timeout_s = int(getattr(settings, 'OLLAMA_TIMEOUT', 120))

    if not enabled:
        return {
            'enabled': False,
            'ready': False,
            'ollama_reachable': False,
            'model_available': False,
            'model': model_name,
            'timeout_seconds': timeout_s,
            'detail': 'AI Business Advisor is disabled via AI_ADVISOR_ENABLED setting.',
            'setup_hint': 'Set AI_ADVISOR_ENABLED=True in backend/.env to enable Qwen3:4B.',
        }

    try:
        resp = requests.get(f'{base_url}/api/tags', timeout=min(5, timeout_s))
        resp.raise_for_status()
        payload = resp.json() if resp.content else {}
    except requests.Timeout:
        return {
            'enabled': True,
            'ready': False,
            'ollama_reachable': False,
            'model_available': False,
            'model': model_name,
            'timeout_seconds': timeout_s,
            'detail': 'Timed out connecting to local Ollama service.',
            'setup_hint': 'Start Ollama locally using `ollama serve`.',
        }
    except requests.RequestException:
        return {
            'enabled': True,
            'ready': False,
            'ollama_reachable': False,
            'model_available': False,
            'model': model_name,
            'timeout_seconds': timeout_s,
            'detail': 'Local Ollama service is not reachable.',
            'setup_hint': f'Start Ollama (`ollama serve`) and ensure `{model_name}` is pulled.',
        }

    installed = [
        str(m.get('name') or m.get('model') or '')
        for m in payload.get('models', [])
        if isinstance(m, dict)
    ]
    has_model = _model_matches(model_name, installed)

    if not has_model:
        return {
            'enabled': True,
            'ready': False,
            'ollama_reachable': True,
            'model_available': False,
            'model': model_name,
            'installed_models': installed,
            'timeout_seconds': timeout_s,
            'detail': f'Required local model `{model_name}` is not installed in Ollama.',
            'setup_hint': f'Run `ollama pull {model_name}` in your terminal.',
        }

    return {
        'enabled': True,
        'ready': True,
        'ollama_reachable': True,
        'model_available': True,
        'model': model_name,
        'timeout_seconds': timeout_s,
        'detail': f'Local Ollama service and `{model_name}` are online and ready.',
        'setup_hint': None,
    }


def chat_with_ollama(messages: list[dict[str, str]], timeout: int | None = None) -> dict[str, Any]:
    """
    Send structured system + conversation messages to local Ollama /api/chat
    strictly using the configured Qwen model (never falls back to another model).
    """
    enabled = bool(getattr(settings, 'AI_ADVISOR_ENABLED', True))
    if not enabled:
        raise OllamaServiceError(
            'AI Business Advisor is currently disabled.',
            status_code=503,
            code='ADVISOR_DISABLED',
        )

    base_url = str(getattr(settings, 'OLLAMA_BASE_URL', 'http://127.0.0.1:11434')).rstrip('/')
    model_name = str(getattr(settings, 'OLLAMA_MODEL', 'qwen3:4b')).strip()
    req_timeout = int(timeout or getattr(settings, 'OLLAMA_TIMEOUT', 120))

    def _post_chat(chat_messages: list[dict[str, str]], num_predict: int) -> dict[str, Any]:
        body = {
            'model': model_name,
            'stream': False,
            'keep_alive': '15m',
            'messages': chat_messages,
            'options': {
                'temperature': 0.2,
                'num_ctx': 8192,
                'num_predict': num_predict,
            },
        }
        try:
            resp = requests.post(f'{base_url}/api/chat', json=body, timeout=req_timeout)
        except requests.Timeout as exc:
            raise OllamaServiceError(
                f'Local Qwen model `{model_name}` timed out after {req_timeout}s. Please ask a narrower question or try again.',
                status_code=504,
                code='OLLAMA_TIMEOUT',
            ) from exc
        except requests.ConnectionError as exc:
            raise OllamaServiceError(
                'Local Ollama service is not running. Start Ollama (`ollama serve`) and ensure `qwen3:4b` is pulled.',
                status_code=503,
                code='OLLAMA_UNREACHABLE',
            ) from exc
        except requests.RequestException as exc:
            raise OllamaServiceError(
                f'Failed to communicate with local Ollama service: {exc}',
                status_code=503,
                code='OLLAMA_REQUEST_ERROR',
            ) from exc

        if resp.status_code == 404:
            raise OllamaServiceError(
                f'Model `{model_name}` is not installed in Ollama. Pull it locally using: ollama pull {model_name}',
                status_code=503,
                code='MODEL_NOT_FOUND',
            )
        if not resp.ok:
            err_detail = ''
            try:
                err_detail = str(resp.json().get('error') or '')
            except Exception:
                err_detail = resp.text[:200]
            if 'not found' in err_detail.lower():
                raise OllamaServiceError(
                    f'Model `{model_name}` is not installed in Ollama. Run: ollama pull {model_name}',
                    status_code=503,
                    code='MODEL_NOT_FOUND',
                )
            raise OllamaServiceError(
                f'Ollama returned HTTP {resp.status_code}: {err_detail or "Unknown error"}',
                status_code=502,
                code='OLLAMA_HTTP_ERROR',
            )

        try:
            return resp.json()
        except ValueError as exc:
            raise OllamaServiceError(
                'Received an invalid JSON response from local Ollama.',
                status_code=502,
                code='OLLAMA_INVALID_JSON',
            ) from exc

    data = _post_chat(messages, num_predict=3072)
    msg_obj = data.get('message') or {}
    raw_content = str(msg_obj.get('content') or '')
    cleaned = sanitize_model_output(raw_content)

    # If Qwen3 spent its token budget inside internal thinking and returned empty content, retry once asking directly
    if not cleaned and (msg_obj.get('thinking') or data.get('done_reason') == 'length'):
        concise_msgs = list(messages) + [
            {'role': 'user', 'content': 'Answer directly and concisely in under 250 words without extended thinking.'}
        ]
        data = _post_chat(concise_msgs, num_predict=3072)
        raw_content = str((data.get('message') or {}).get('content') or '')
        cleaned = sanitize_model_output(raw_content)

    if not cleaned:
        raise OllamaServiceError(
            f'Local model `{model_name}` returned an empty response.',
            status_code=502,
            code='OLLAMA_EMPTY_RESPONSE',
        )

    return {
        'content': cleaned,
        'model': str(data.get('model') or model_name),
        'total_duration_ms': round(float(data.get('total_duration', 0)) / 1_000_000.0, 1) if data.get('total_duration') else None,
        'eval_count': data.get('eval_count'),
    }
