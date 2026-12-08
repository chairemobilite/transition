/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */

/**
 * The kinds of files a user can upload to the server. Each kind has its own
 * socket route, and the server decides where to save the file and what to do
 * with it, so the client never sends a directory or a file name.
 */
export type TransitionUploadKind =
    | 'importNodes'
    | 'importAgencies'
    | 'importLines'
    | 'importPaths'
    | 'importScenarios'
    | 'importServices'
    | 'gtfs'
    | 'batchRouting'
    | 'batchAccessMap';
