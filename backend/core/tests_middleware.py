from django.http import HttpResponse
from django.test import RequestFactory, SimpleTestCase

from core.middleware import RequestLoggingMiddleware


class RequestLoggingMiddlewareTests(SimpleTestCase):
    def test_logs_http_method_path_status_and_duration_without_query_string(self):
        middleware = RequestLoggingMiddleware(
            lambda request: HttpResponse(status=201)
        )
        request_factory = RequestFactory()

        for method in ('get', 'post'):
            with self.subTest(method=method):
                request = getattr(request_factory, method)(
                    '/api/bookings/?token=private-value'
                )

                with self.assertLogs('http.access', level='INFO') as captured:
                    response = middleware(request)

                self.assertEqual(response.status_code, 201)
                self.assertIn(f'method={method.upper()}', captured.output[0])
                self.assertIn('path=/api/bookings/', captured.output[0])
                self.assertIn('status=201', captured.output[0])
                self.assertIn('duration_ms=', captured.output[0])
                self.assertNotIn('private-value', captured.output[0])
