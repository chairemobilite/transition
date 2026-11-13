/*
 * Copyright Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import type { Knex } from 'knex';

const tableName = 'tr_jobs';

export async function up(knex: Knex): Promise<unknown> {
    await knex.schema.alterTable(tableName, (table) => {
        table.text('name').nullable();
    });
    // The batch accessibility map jobs already have a name entered by the
    // user, saved with their parameters. It is copied, not moved: the
    // parameters of a job stay as they were when it was run.
    // The regular expression removes the leading and trailing white space of
    // the name, including tabs and line breaks, as is done for the name of a
    // job when it is created. A name that is then empty is saved as no name.
    return knex(tableName)
        .where('type', 'batchAccessMap')
        .update({
            name: knex.raw(
                'nullif(regexp_replace(' +
                    'data->\'parameters\'->\'batchAccessMapAttributes\'->>\'calculationName\', ' +
                    '\'^\\s+|\\s+$\', \'\', \'g\'), \'\')'
            )
        });
}

export async function down(knex: Knex): Promise<unknown> {
    return knex.schema.alterTable(tableName, (table) => {
        table.dropColumn('name');
    });
}
