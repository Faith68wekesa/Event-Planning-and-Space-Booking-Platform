import logging
from time import perf_counter


access_logger = logging.getLogger('http.access')


class RequestLoggingMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        started_at = perf_counter()
        response = self.get_response(request)
        duration_ms = (perf_counter() - started_at) * 1000
        access_logger.info(
            'HTTP method=%s path=%s status=%s duration_ms=%.2f',
            request.method,
            request.path,
            response.status_code,
            duration_ms,
        )
        return response
