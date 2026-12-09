from django.contrib import admin
from django.urls import include, path
from oauth2_provider import urls as oauth2_urls

from .token_view import DashboardTokenView
from .views import (
    ChangePasswordView,
    CSRFTokenView,
    LogoutView,
    RegisterView,
    ResetUserPasswordView,
    SetUserActiveView,
    SetUserNameView,
    SignInView,
)

urlpatterns = [
    path('auth/admin/', admin.site.urls),
    path('auth/api/v1/register/', RegisterView.as_view(), name='register'),
    path('auth/api/v1/signin/', SignInView.as_view(), name='sign-in'),
    path('auth/api/v1/csrf/', CSRFTokenView.as_view(), name='csrf'),
    path(
        'auth/api/v1/me/change-password/',
        ChangePasswordView.as_view(),
        name='change-password',
    ),
    # Mounted before the oauth2_provider include below so this wins over
    # its own 'token/' route — see token_view.py for why (httpOnly refresh
    # cookie, which oauth-client.ts relies on entirely).
    path('auth/o/token/', DashboardTokenView.as_view(), name='token'),
    path('auth/o/logout/', LogoutView.as_view(), name='logout'),
    path('auth/o/', include(oauth2_urls)),
    path(
        'auth/api/v1/internal/users/<int:user_id>/',
        SetUserActiveView.as_view(),
        name='internal-set-user-active',
    ),
    path(
        'auth/api/v1/internal/users/<int:user_id>/name/',
        SetUserNameView.as_view(),
        name='internal-set-user-name',
    ),
    path(
        'auth/api/v1/internal/users/<int:user_id>/reset-password/',
        ResetUserPasswordView.as_view(),
        name='internal-reset-user-password',
    ),
]
