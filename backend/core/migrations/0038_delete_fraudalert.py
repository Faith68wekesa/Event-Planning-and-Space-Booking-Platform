from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0037_verificationdocument_listing'),
    ]

    operations = [
        migrations.DeleteModel(
            name='FraudAlert',
        ),
    ]
