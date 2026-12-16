/*
 * Copyright 2022, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import path from 'path';
import type SocketIO from 'socket.io';
import _merge from 'lodash/merge';

import { fileManager } from '../utils/filesystem/fileManager';
import type { FileUploadStatus, UploadChunkInfo } from 'chaire-lib-common/lib/utils/files/fileUpload/types';

export type FileUploadServerOptions = {
    acceptTypes: string[];
    maxFileSizeMB: number;
    chunkSizeMB: number;
    transmissionDelayInMS: number;
    overwriteExistingFile: boolean;
};

/**
 * What to do with an uploaded file. For `importerObject` and `importOnly`, the
 * `importer.<objectsName>Imported` event is sent to the client once the file is
 * imported.
 */
export type ObjectImporter =
    | {
          type: 'importerObject';
          /** Name of the imported objects, for the event sent to the client */
          objectsName: string;
          object: {
              import: (filePath: string) => Promise<unknown>;
              attributes?: unknown;
          };
      }
    | {
          type: 'function';
          fct: (socket: SocketIO.Socket, absoluteUserDir: string, filePath: string) => void;
      }
    | {
          type: 'importOnly';
          /** Name of the imported objects, for the event sent to the client */
          objectsName: string;
      };

/**
 * Definition of a kind of file users can upload: where the server saves the
 * file and what it does with it. The client only chooses the kind, with the
 * `uploadFileChunk.<kind>` socket route, and sends the file in chunks.
 */
export type UploadDefinition = {
    /** Absolute path of the directory where to save the file */
    directory: string;
    /**
     * Name of the file in the directory. All uploads of a kind have the same
     * name, so a new upload replaces the previous one.
     */
    fileName: string;
    /** What to do with the file once it is uploaded, nothing if not set */
    importer?: ObjectImporter;
};

export default function (
    socket: SocketIO.Socket,
    absoluteUserDir: string,
    uploadDefinitions: { [kind: string]: UploadDefinition },
    options: Partial<FileUploadServerOptions> = {}
) {
    const allOptions: FileUploadServerOptions = _merge(
        {
            acceptTypes: [], // it seems Chrome can not detect .geojson files, so we must accept any mime types...     // empty array: accepts any file
            maxFileSizeMB: 256,
            chunkSizeMB: 50,
            transmissionDelayInMS: 0,
            overwriteExistingFile: true
        },
        options
    );

    const handleFileImport = (uploadDefinition: UploadDefinition, filePath: string) => {
        const importer = uploadDefinition.importer;
        if (importer === undefined) {
            return; // No import to run on this file
        }
        if (importer.type === 'importerObject') {
            importer.object
                .import(filePath)
                .then(() => {
                    console.log('finished importing file', filePath);
                    socket.emit(`importer.${importer.objectsName}Imported`, importer.object.attributes);
                })
                .catch((error) => {
                    console.error(error);
                });
        } else if (importer.type === 'function') {
            importer.fct(socket, absoluteUserDir, filePath);
        } else {
            console.log('Nothing to import for file', filePath);
            socket.emit(`importer.${importer.objectsName}Imported`);
        }
    };

    // Get the absolute path of the file of an upload kind, and make sure the directory exists
    const prepareUploadFileAndDir = (uploadDefinition: UploadDefinition): string => {
        fileManager.directoryManager.createDirectoryIfNotExistsAbsolute(uploadDefinition.directory);
        return path.join(uploadDefinition.directory, uploadDefinition.fileName);
    };

    // Get the chunk size for upload from the server
    socket.on('getChunkSize', (callback: (chunkSize: number) => void) => {
        callback(allOptions.chunkSizeMB * 1024 * 1024); // Send chunk size in bytes
    });

    Object.keys(uploadDefinitions).forEach((kind) => {
        const uploadDefinition = uploadDefinitions[kind];

        // Handle chunked file uploads
        socket.on(
            `uploadFileChunk.${kind}`,
            (chunk: Buffer, chunkInfo: UploadChunkInfo, progressCallback: (response: FileUploadStatus) => void) => {
                try {
                    const saveToFile = prepareUploadFileAndDir(uploadDefinition);

                    // Append the chunk to the file, or write the file if it is the first chunk
                    const writeResult =
                        chunkInfo.chunkIndex === 0
                            ? fileManager.writeFileAbsolute(saveToFile, chunk)
                            : fileManager.appendFileAbsolute(saveToFile, chunk);
                    if (writeResult === null) {
                        progressCallback({ status: 'error', error: 'CannotWriteChunk' });
                        return;
                    }

                    // If it's the last chunk, finalize the upload
                    if (chunkInfo.chunkIndex + 1 === chunkInfo.totalChunks) {
                        progressCallback({ status: 'completed' });

                        // Import the file if necessary
                        handleFileImport(uploadDefinition, saveToFile);
                    } else {
                        progressCallback({
                            status: 'uploading',
                            progress: (chunkInfo.chunkIndex + 1) / chunkInfo.totalChunks
                        });
                    }
                } catch (error) {
                    console.error('Error uploading file chunk', error);
                    progressCallback({ status: 'error', error: 'ErrorUploadingChunk' });
                }
            }
        );
    });
}
