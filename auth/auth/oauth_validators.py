from oauth2_provider.oauth2_validators import OAuth2Validator


# Extends the OIDC id_token with exactly the claims core/'s
# CurrentUserService actually reads (email, name) — nothing about role or
# any other business data, same boundary this service has kept throughout.
class DashboardOAuth2Validator(OAuth2Validator):
    def get_additional_claims(self, request):
        return {
            'email': request.user.email,
            'name': request.user.full_name,
        }
