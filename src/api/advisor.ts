import { apiRequest } from './client';

export interface AdvisorOllamaStatus {
  enabled: boolean;
  ready: boolean;
  ollama_reachable: boolean;
  model_available: boolean;
  model: string;
  timeout_seconds: number;
  detail: string;
  setup_hint: string | null;
}

export interface AdvisorStatusResponse {
  ollama: AdvisorOllamaStatus;
  business: {
    business_id: number;
    business_name: string;
    has_analysis: boolean;
    latest_analysis_id: number | null;
  };
}

export interface AdvisorConversationItem {
  conversation_id: number;
  title: string | null;
  created_at: string | null;
  updated_at: string | null;
  message_count?: number;
  last_message_preview?: string | null;
}

export interface AdvisorMessageItem {
  message_id: number;
  sender: 'USER' | 'ASSISTANT';
  message_text: string;
  created_at: string;
}

export interface ConversationDetailResponse {
  conversation: AdvisorConversationItem;
  messages: AdvisorMessageItem[];
}

export interface SendAdvisorMessageResponse {
  conversation: AdvisorConversationItem;
  user_message: AdvisorMessageItem;
  assistant_message: AdvisorMessageItem;
  meta: {
    model: string;
    duration_ms: number | null;
    analysis_available: boolean;
    analysis_id: number | null;
    snapshot_date: string | null;
    dataset_origin: string | null;
    matched_products: string[];
  };
}

export function getAdvisorStatusApi(): Promise<AdvisorStatusResponse> {
  return apiRequest<AdvisorStatusResponse>('/api/advisor/status/', {
    method: 'GET',
    auth: true,
  });
}

export function listConversationsApi(): Promise<{ conversations: AdvisorConversationItem[] }> {
  return apiRequest<{ conversations: AdvisorConversationItem[] }>('/api/advisor/conversations/', {
    method: 'GET',
    auth: true,
  });
}

export function createConversationApi(title?: string): Promise<ConversationDetailResponse> {
  return apiRequest<ConversationDetailResponse>('/api/advisor/conversations/', {
    method: 'POST',
    auth: true,
    body: title ? { title } : {},
  });
}

export function getConversationDetailApi(conversationId: number): Promise<ConversationDetailResponse> {
  return apiRequest<ConversationDetailResponse>(`/api/advisor/conversations/${conversationId}/`, {
    method: 'GET',
    auth: true,
  });
}

export function deleteConversationApi(conversationId: number): Promise<void> {
  return apiRequest<void>(`/api/advisor/conversations/${conversationId}/`, {
    method: 'DELETE',
    auth: true,
  });
}

export function sendAdvisorMessageApi(
  conversationId: number,
  message: string,
  analysisId?: number | null,
): Promise<SendAdvisorMessageResponse> {
  return apiRequest<SendAdvisorMessageResponse>(`/api/advisor/conversations/${conversationId}/messages/`, {
    method: 'POST',
    auth: true,
    body: {
      message,
      ...(analysisId ? { analysis_id: analysisId } : {}),
    },
  });
}
