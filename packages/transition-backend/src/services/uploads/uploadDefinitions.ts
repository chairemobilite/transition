/*
 * Copyright 2022, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import path from 'path';
import StreamZip from 'node-stream-zip';
import type SocketIO from 'socket.io';

import { directoryManager } from 'chaire-lib-backend/lib/utils/filesystem/directoryManager';
import type { UploadDefinition } from 'chaire-lib-backend/lib/api/uploads.socketRoutes';
import type { TransitionUploadKind } from 'transition-common/lib/services/uploads/types';
import GtfsImportPreparation from '../gtfsImport/GtfsImportPreparation';
import agenciesImporter from '../importers/AgenciesImporter';
import nodesImporter from '../importers/NodesImporter';
import scenariosImporter from '../importers/ScenariosImporter';
import servicesImporter from '../importers/ServicesImporter';
import linesImporter from '../importers/LinesImporter';
import pathsImporter from '../importers/PathsImporter';

const gtfsImportFunction = async (socket: SocketIO.Socket, absoluteUserDir: string, filePath: string) => {
    const gtfsFilesDirectoryPath = `${absoluteUserDir}/gtfs/gtfs/`;
    // gtfs zip file
    //const gtfsDirectoryPath = fileUploader.options.uploadDirectory;
    directoryManager.createDirectoryIfNotExistsAbsolute(gtfsFilesDirectoryPath);
    directoryManager.emptyDirectoryAbsolute(gtfsFilesDirectoryPath);

    // TODO: Consider moving to an `extract` method if this is needed anywhere else
    try {
        const zip = new StreamZip.async({ file: filePath });
        zip.on('extract', (entry, file) => {
            console.log(`GTFS import: extracted ${entry.name} to ${file}`);
        });
        // This extracts in a stream-based manner so the data is never full loaded in RAM.
        const count = await zip.extract(null, gtfsFilesDirectoryPath);
        console.log(`GTFS import: extracted ${count} entries`);

        await zip.close();
        console.log('GTFS zip file upload Complete.');
        socket.emit('gtfsImporter.gtfsFileUnzipped');

        const importData = await GtfsImportPreparation.prepare(gtfsFilesDirectoryPath);
        socket.emit('gtfsImporter.gtfsFilePrepared', importData);
        console.log('GTFS zip file prepared');
    } catch (err) {
        console.error('Error importing gtfs file', err);
        socket.emit('gtfsImporter.gtfsUploadError', 'error importing gtfs file ' + String(err));
    }
};

/**
 * Get the definitions of the kinds of files a user can upload. The server
 * decides where each kind is saved and what is done with it, the client only
 * chooses the kind.
 *
 * @param absoluteUserDir The absolute path of the user's data directory
 */
export const getUploadDefinitions = (absoluteUserDir: string): Record<TransitionUploadKind, UploadDefinition> => {
    const importsDir = `${absoluteUserDir}/imports`;
    return {
        importNodes: {
            directory: importsDir,
            fileName: 'nodes.geojson',
            importer: { type: 'importerObject', objectsName: 'nodes', object: nodesImporter }
        },
        importAgencies: {
            directory: importsDir,
            fileName: 'agencies.json',
            importer: { type: 'importerObject', objectsName: 'agencies', object: agenciesImporter }
        },
        importLines: {
            directory: importsDir,
            fileName: 'lines.json',
            importer: { type: 'importerObject', objectsName: 'lines', object: linesImporter }
        },
        importPaths: {
            directory: importsDir,
            fileName: 'paths.geojson',
            importer: { type: 'importerObject', objectsName: 'paths', object: pathsImporter }
        },
        importScenarios: {
            directory: importsDir,
            fileName: 'scenarios.json',
            importer: { type: 'importerObject', objectsName: 'scenarios', object: scenariosImporter }
        },
        importServices: {
            directory: importsDir,
            fileName: 'services.json',
            importer: { type: 'importerObject', objectsName: 'services', object: servicesImporter }
        },
        gtfs: {
            directory: `${absoluteUserDir}/gtfs`,
            fileName: 'import.zip',
            importer: { type: 'function', fct: gtfsImportFunction }
        },
        // The csv files are used by the batch calculations, they are not imported
        batchRouting: { directory: importsDir, fileName: 'batchRouting.csv' },
        batchAccessMap: { directory: importsDir, fileName: 'batchAccessMap.csv' }
    };
};

/**
 * Get the absolute path of the last file of a kind uploaded by a user
 *
 * @param userId The ID of the user who uploaded the file
 * @param kind The kind of upload
 */
export const getUploadedFilePath = (userId: number, kind: TransitionUploadKind): string => {
    const uploadDefinition = getUploadDefinitions(`${directoryManager.userDataDirectory}/${userId}`)[kind];
    return path.join(uploadDefinition.directory, uploadDefinition.fileName);
};
