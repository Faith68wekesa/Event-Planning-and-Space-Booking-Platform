from django.conf import settings
from django.core.files.storage import FileSystemStorage, Storage
from django.utils.deconstruct import deconstructible


@deconstructible
class PrivateDocumentStorage(Storage):
    def __init__(self):
        if settings.R2_ENABLED:
            from storages.backends.s3 import S3Storage

            self.backend = S3Storage(**settings.R2_PRIVATE_STORAGE_OPTIONS)
        else:
            self.backend = FileSystemStorage(location=settings.PRIVATE_MEDIA_ROOT)

    def _open(self, name, mode='rb'):
        return self.backend._open(name, mode)

    def _save(self, name, content):
        return self.backend._save(name, content)

    def delete(self, name):
        return self.backend.delete(name)

    def exists(self, name):
        return self.backend.exists(name)

    def listdir(self, path):
        return self.backend.listdir(path)

    def size(self, name):
        return self.backend.size(name)

    def path(self, name):
        return self.backend.path(name)

    def url(self, name):
        return self.backend.url(name)

    def get_accessed_time(self, name):
        return self.backend.get_accessed_time(name)

    def get_created_time(self, name):
        return self.backend.get_created_time(name)

    def get_modified_time(self, name):
        return self.backend.get_modified_time(name)
