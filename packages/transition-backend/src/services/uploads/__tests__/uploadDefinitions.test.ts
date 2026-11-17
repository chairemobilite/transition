/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import path from 'path';
import { directoryManager } from 'chaire-lib-backend/lib/utils/filesystem/directoryManager';
import { getUploadDefinitions, getUploadedFilePath } from '../uploadDefinitions';

describe('Upload definitions', () => {
    const absoluteUserDir = '/path/to/userData/3';

    test('Every kind saves a file directly in a directory of the user', () => {
        Object.values(getUploadDefinitions(absoluteUserDir)).forEach((uploadDefinition) => {
            expect(path.dirname(uploadDefinition.directory)).toEqual(absoluteUserDir);
            expect(path.basename(uploadDefinition.fileName)).toEqual(uploadDefinition.fileName);
            expect(['', '.', '..']).not.toContain(uploadDefinition.fileName);
        });
    });

    test('Only the objects and gtfs are imported', () => {
        const uploadDefinitions = getUploadDefinitions(absoluteUserDir);
        expect(uploadDefinitions.importNodes.importer).toEqual(
            expect.objectContaining({ type: 'importerObject', objectsName: 'nodes' })
        );
        expect(uploadDefinitions.gtfs.importer?.type).toEqual('function');
        expect(uploadDefinitions.batchRouting.importer).toBeUndefined();
        expect(uploadDefinitions.batchAccessMap.importer).toBeUndefined();
    });

    test('Get the path of an uploaded file', () => {
        expect(getUploadedFilePath(3, 'batchRouting')).toEqual(
            path.join(directoryManager.userDataDirectory, '3', 'imports', 'batchRouting.csv')
        );
        expect(getUploadedFilePath(3, 'gtfs')).toEqual(
            path.join(directoryManager.userDataDirectory, '3', 'gtfs', 'import.zip')
        );
    });
});
