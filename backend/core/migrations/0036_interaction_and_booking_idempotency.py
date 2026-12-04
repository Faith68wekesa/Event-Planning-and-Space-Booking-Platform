from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0035_eventplannedlisting'),
    ]

    operations = [
        migrations.AlterField(
            model_name='userinteraction',
            name='event_type',
            field=models.CharField(
                choices=[
                    ('SEARCH', 'Search Performed'),
                    ('LISTING_VIEW', 'Listing Viewed'),
                    ('LISTING_CLICK', 'Listing Clicked'),
                    ('CATEGORY_INTEREST', 'Category Interest'),
                    ('RECOMMENDATION_FEEDBACK', 'Recommendation Feedback'),
                    ('BOOKING_FORM_OPEN', 'Booking Form Opened'),
                    ('BOOKING_SUBMITTED', 'Booking Request Submitted'),
                    ('BOOKING_STATUS_CHANGE', 'Booking Status Changed'),
                ],
                db_index=True,
                max_length=30,
            ),
        ),
        migrations.AddField(
            model_name='userinteraction',
            name='client_event_id',
            field=models.UUIDField(blank=True, null=True, unique=True),
        ),
        migrations.AddField(
            model_name='booking',
            name='client_submission_id',
            field=models.UUIDField(blank=True, null=True, unique=True),
        ),
        migrations.AlterField(
            model_name='userinteraction',
            name='listing_type',
            field=models.CharField(
                blank=True,
                choices=[
                    ('VENUE', 'Venue / Space'),
                    ('SERVICE', 'Service Listing'),
                    ('VENDOR', 'Vendor / Service'),
                ],
                max_length=20,
                null=True,
            ),
        ),
    ]
