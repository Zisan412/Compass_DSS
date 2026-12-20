"""Tests for COMPASS authentication, JWT lifecycle, profile management, and isolation."""

from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from apps.accounts.models import Business, User


class AuthFlowTests(APITestCase):
    def setUp(self):
        self.register_url = reverse('auth-register')
        self.login_url = reverse('auth-login')
        self.refresh_url = reverse('auth-refresh')
        self.me_url = reverse('auth-me')

    def _register_user(
        self,
        email='owner@abcelectronics.in',
        password='Compass@2026',
        full_name='Zisan Shaikh',
        business_name='ABC Electronics',
    ):
        return self.client.post(
            self.register_url,
            {
                'full_name': full_name,
                'business_name': business_name,
                'email': email,
                'password': password,
            },
            format='json',
        )

    def test_1_successful_user_registration(self):
        response = self._register_user()
        self.assertEqual(response.status_code, status.HTTP_201_CREATED)
        data = response.json()

        self.assertIn('access', data)
        self.assertIn('refresh', data)
        self.assertEqual(data['user']['email'], 'owner@abcelectronics.in')
        self.assertEqual(data['user']['full_name'], 'Zisan Shaikh')
        self.assertNotIn('password', data['user'])
        self.assertEqual(data['business']['business_name'], 'ABC Electronics')

        user = User.objects.get(email='owner@abcelectronics.in')
        self.assertNotEqual(user.password, 'Compass@2026')
        self.assertTrue(user.check_password('Compass@2026'))
        self.assertEqual(Business.objects.get(owner_user=user).business_name, 'ABC Electronics')

    def test_2_duplicate_email_rejection(self):
        first = self._register_user(email='dup@example.com')
        self.assertEqual(first.status_code, status.HTTP_201_CREATED)

        second = self._register_user(email='DUP@example.com')
        self.assertEqual(second.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('email', second.json())
        self.assertEqual(User.objects.filter(email__iexact='dup@example.com').count(), 1)

    def test_3_successful_login(self):
        self._register_user(email='login@example.com', password='StrongPassword@9')
        response = self.client.post(
            self.login_url,
            {'email': 'LOGIN@example.com', 'password': 'StrongPassword@9'},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        data = response.json()
        self.assertIn('access', data)
        self.assertIn('refresh', data)
        self.assertEqual(data['user']['email'], 'login@example.com')
        self.assertNotIn('password', data['user'])
        self.assertIsNotNone(data['business'])

    def test_4_incorrect_password_rejection(self):
        self._register_user(email='wrongpw@example.com', password='CorrectPass@2026')
        response = self.client.post(
            self.login_url,
            {'email': 'wrongpw@example.com', 'password': 'WrongPassword!1'},
            format='json',
        )
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertNotIn('access', response.json())

    def test_5_jwt_refresh(self):
        reg = self._register_user(email='refresh@example.com').json()
        refresh_response = self.client.post(
            self.refresh_url,
            {'refresh': reg['refresh']},
            format='json',
        )
        self.assertEqual(refresh_response.status_code, status.HTTP_200_OK)
        new_access = refresh_response.json().get('access')
        self.assertTrue(new_access)

        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {new_access}')
        me_response = self.client.get(self.me_url)
        self.assertEqual(me_response.status_code, status.HTTP_200_OK)
        self.assertEqual(me_response.json()['user']['email'], 'refresh@example.com')

    def test_6_authenticated_profile_retrieval(self):
        reg = self._register_user(email='me@example.com', business_name='Me Retail').json()
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {reg['access']}")
        response = self.client.get(self.me_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        data = response.json()
        self.assertEqual(data['user']['email'], 'me@example.com')
        self.assertEqual(data['business']['business_name'], 'Me Retail')
        self.assertNotIn('password', data['user'])

    def test_7_profile_update(self):
        reg = self._register_user(email='update@example.com', business_name='Old Name').json()
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {reg['access']}")

        patch_resp = self.client.patch(
            self.me_url,
            {
                'full_name': 'Updated Owner',
                'business_name': 'Updated Electronics LLP',
                'business_type': 'Wholesale Distribution',
                'contact_number': '+91 98765 00000',
                'address': '42 MG Road, Pune',
            },
            format='json',
        )
        self.assertEqual(patch_resp.status_code, status.HTTP_200_OK)
        body = patch_resp.json()
        self.assertEqual(body['user']['full_name'], 'Updated Owner')
        self.assertEqual(body['business']['business_name'], 'Updated Electronics LLP')
        self.assertEqual(body['business']['business_type'], 'Wholesale Distribution')
        self.assertEqual(body['business']['contact_number'], '+91 98765 00000')
        self.assertEqual(body['business']['address'], '42 MG Road, Pune')

    def test_8_unauthenticated_api_access_rejection(self):
        get_resp = self.client.get(self.me_url)
        self.assertEqual(get_resp.status_code, status.HTTP_401_UNAUTHORIZED)

        patch_resp = self.client.patch(self.me_url, {'full_name': 'Hacker'}, format='json')
        self.assertEqual(patch_resp.status_code, status.HTTP_401_UNAUTHORIZED)

        self.client.credentials(HTTP_AUTHORIZATION='Bearer invalid.token.value')
        bad_token_resp = self.client.get(self.me_url)
        self.assertEqual(bad_token_resp.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_9_user_data_isolation(self):
        user_a = self._register_user(email='usera@example.com', business_name='Alpha Traders').json()
        user_b = self._register_user(email='userb@example.com', business_name='Beta Traders').json()

        # Authenticate as User A and attempt to spoof User B IDs in PATCH payload
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {user_a['access']}")
        patch_resp = self.client.patch(
            self.me_url,
            {
                'user_id': user_b['user']['user_id'],
                'business_id': user_b['business']['business_id'],
                'owner_user_id': user_b['user']['user_id'],
                'business_name': 'Alpha Updated Only',
            },
            format='json',
        )
        self.assertEqual(patch_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(patch_resp.json()['user']['user_id'], user_a['user']['user_id'])
        self.assertEqual(patch_resp.json()['business']['business_id'], user_a['business']['business_id'])
        self.assertEqual(patch_resp.json()['business']['business_name'], 'Alpha Updated Only')

        # Verify User B remains completely untouched
        user_b_db = User.objects.get(pk=user_b['user']['user_id'])
        biz_b_db = Business.objects.get(pk=user_b['business']['business_id'])
        self.assertEqual(user_b_db.email, 'userb@example.com')
        self.assertEqual(biz_b_db.business_name, 'Beta Traders')
