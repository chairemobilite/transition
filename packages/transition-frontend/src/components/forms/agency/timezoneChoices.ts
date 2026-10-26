/*
 * Copyright Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import { getAllTimezones } from 'countries-and-timezones';

/**
 * Time zone choices for an agency: every name of the IANA time zone
 * database, which GTFS uses for agency_timezone. Aliases, like
 * America/Montreal, are included because GTFS feeds still use them. Their
 * label shows the time zone they point to.
 *
 * Factory is left out: it is not a time zone, but the name the tz database
 * uses when the time zone is unknown, and JavaScript's Intl rejects it.
 */
export const timezoneChoices: { label: string; value: string }[] = Object.values(getAllTimezones({ deprecated: true }))
    .filter((timezone) => timezone.name !== 'Factory')
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((timezone) => ({
        label: timezone.aliasOf ? `${timezone.name} (${timezone.aliasOf})` : timezone.name,
        value: timezone.name
    }));
