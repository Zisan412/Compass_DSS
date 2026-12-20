import { apiRequest } from './client';

export interface BackendUser {
  user_id: number;
  full_name: string;
  email: string;
  is_active: boolean;
  last_login: string | null;
  created_at: string;
  updated_at: string;
}

export interface BackendBusiness {
  business_id: number;
  business_name: string;
  business_type: string | null;
  contact_number: string | null;
  address: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuthResponse {
  access: string;
  refresh: string;
  user: BackendUser;
  business: BackendBusiness | null;
}

export interface MeResponse {
  user: BackendUser;
  business: BackendBusiness | null;
}

export interface UpdateMePayload {
  full_name?: string;
  email?: string;
  new_password?: string;
  business_name?: string;
  business_type?: string | null;
  contact_number?: string | null;
  address?: string | null;
}

export function registerApi(payload: {
  full_name: string;
  business_name: string;
  email: string;
  password: string;
}): Promise<AuthResponse> {
  return apiRequest<AuthResponse>('/api/auth/register/', {
    method: 'POST',
    auth: false,
    body: payload,
  });
}

export function loginApi(payload: { email: string; password: string }): Promise<AuthResponse> {
  return apiRequest<AuthResponse>('/api/auth/login/', {
    method: 'POST',
    auth: false,
    body: payload,
  });
}

export function getMeApi(): Promise<MeResponse> {
  return apiRequest<MeResponse>('/api/auth/me/', {
    method: 'GET',
    auth: true,
  });
}

export function updateMeApi(payload: UpdateMePayload): Promise<MeResponse> {
  return apiRequest<MeResponse>('/api/auth/me/', {
    method: 'PATCH',
    auth: true,
    body: payload,
  });
}
