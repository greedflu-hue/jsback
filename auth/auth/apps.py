from django.apps import AppConfig


class AuthProjectConfig(AppConfig):
    name = 'auth'
    label = 'auth_project'  # avoids clashing with django.contrib.auth
    verbose_name = 'Auth Project'
