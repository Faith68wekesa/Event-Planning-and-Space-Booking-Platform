from rest_framework.permissions import BasePermission


class IsAuthenticatedCustomer(BasePermission):
    """
    Require an authenticated customer to create bookings.
    """

    message = "Only authenticated customers can create bookings."

    def has_permission(self, request, view):
        if getattr(view, 'action', None) != 'create':
            return True

        user = request.user

        return (
            user.is_authenticated
            and user.role == 'CUSTOMER'
        )


class IsPlatformAdmin(BasePermission):
    message = "Access denied: platform administrator privileges required."

    def has_permission(self, request, view):
        user = request.user
        return bool(
            user
            and user.is_authenticated
            and (
                getattr(user, 'role', '') == 'ADMIN'
                or getattr(user, 'is_staff', False)
                or getattr(user, 'is_superuser', False)
            )
        )
