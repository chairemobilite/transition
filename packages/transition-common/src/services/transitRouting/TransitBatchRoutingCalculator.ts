/*
 * Copyright 2022, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import TrError from 'chaire-lib-common/lib/utils/TrError';
import serviceLocator from 'chaire-lib-common/lib/utils/ServiceLocator';
import { TrRoutingConstants } from 'chaire-lib-common/lib/api/TrRouting';
import type { TransitBatchCalculationResult } from '../batchCalculation/types';
import * as Status from 'chaire-lib-common/lib/utils/Status';
import type TransitOdDemandFromCsv from '../transitDemand/TransitOdDemandFromCsv';
import { type BatchCalculationParameters, isBatchParametersValid } from '../batchCalculation/types';
import type { BatchRoutingOdDemandFromCsvAttributes } from '../transitDemand/types';

export class TransitBatchRoutingCalculator {
    private static async _calculate(
        params: BatchRoutingOdDemandFromCsvAttributes,
        queryAttributes: BatchCalculationParameters,
        calculationName: string
    ): Promise<any> {
        return new Promise((resolve, reject) => {
            serviceLocator.socketEventManager.emit(
                TrRoutingConstants.BATCH_ROUTE,
                params,
                queryAttributes,
                calculationName,
                (routingStatus: Status.Status<TransitBatchCalculationResult>) => {
                    if (Status.isStatusOk(routingStatus)) {
                        resolve(Status.unwrap(routingStatus));
                    } else if (routingStatus.error === 'UserDiskQuotaReached') {
                        reject(
                            new TrError(
                                'Maximum allowed disk space reached',
                                'TRJOB0001',
                                'transit:transitRouting:errors:UserDiskQuotaReached'
                            )
                        );
                    } else {
                        reject(routingStatus.error);
                    }
                }
            );
        });
    }

    /**
     * Start a batch routing calculation on the server.
     *
     * @param transitDemand The demand to route, from a csv file
     * @param queryAttributes The routing parameters of the calculation
     * @param calculationName Name given by the user to the calculation. It
     * is an empty string when the user gave no name.
     * @returns The result of the calculation
     * @throws A `TrError` when the demand or the routing parameters are
     * invalid, or when the server returns an error.
     */
    static async calculate(
        transitDemand: TransitOdDemandFromCsv,
        queryAttributes: BatchCalculationParameters,
        calculationName: string
    ): Promise<TransitBatchCalculationResult> {
        if (!transitDemand.isValid()) {
            const trError = new TrError(
                'cannot calculate transit batch route: the CSV file data is invalid',
                'TRBROUTING0001',
                'transit:transitRouting:errors:TransitBatchRouteCannotBeCalculatedBecauseError'
            );
            console.error(trError.export());
            throw trError;
        }
        if (!isBatchParametersValid(queryAttributes).valid) {
            const trError = new TrError(
                'cannot calculate transit batch route: the routing parameters are invalid',
                'TRBROUTING0002',
                'transit:transitRouting:errors:TransitBatchRouteCannotBeCalculatedBecauseError'
            );
            console.error(trError.export());
            throw trError;
        }

        const parameters = transitDemand.getCurrentFileAndMapping();
        if (!parameters) {
            throw new TrError(
                'cannot calculate transit batch route: demand parameters not set',
                'TRBROUTING0003',
                'transit:transitRouting:errors:TransitBatchRouteCannotBeCalculatedBecauseError'
            );
        }

        try {
            const batchResult = await TransitBatchRoutingCalculator._calculate(
                parameters,
                queryAttributes,
                calculationName
            );
            return batchResult;
        } catch (error) {
            // TODO Better handle erroneous and success return statuses
            if (TrError.isTrError(error)) {
                throw error;
            }
            const trError = new TrError(
                `cannot calculate transit batch route with trRouting: ${error}`,
                'TRBROUTING0001',
                'transit:transitRouting:errors:TransitBatchRouteCannotBeCalculatedBecauseError'
            );
            console.error(trError.export());
            throw trError;
            // FIXME:  Not part of the promise, can't resolve the error here
            // resolve(trError.export());
        }
    }

    static async getCalculationParametersForJob(jobId: number): Promise<{
        parameters: BatchCalculationParameters;
        demand: BatchRoutingOdDemandFromCsvAttributes;
        csvFields: string[];
        calculationName?: string;
    }> {
        return new Promise((resolve, reject) => {
            serviceLocator.socketEventManager.emit(
                TrRoutingConstants.BATCH_ROUTE_REPLAY,
                jobId,
                (
                    routingStatus: Status.Status<{
                        parameters: BatchCalculationParameters;
                        demand: BatchRoutingOdDemandFromCsvAttributes;
                        csvFields: string[];
                        calculationName?: string;
                    }>
                ) => {
                    if (Status.isStatusOk(routingStatus)) {
                        resolve(Status.unwrap(routingStatus));
                    } else if (routingStatus.error === 'InputFileUnavailable') {
                        reject(
                            new TrError(
                                'Input file has not been found',
                                'TRJOB0002',
                                'transit:batchCalculation:errors:InputFileUnavailable'
                            )
                        );
                    } else {
                        reject(routingStatus.error);
                    }
                }
            );
        });
    }
}

export default TransitBatchRoutingCalculator;
