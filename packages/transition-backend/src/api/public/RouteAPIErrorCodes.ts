/*
 * Copyright 2026, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import { TrRoutingErrorCodes } from 'chaire-lib-common/lib/services/transitRouting/types';
import { RoutingErrorCodes } from 'chaire-lib-common/lib/services/routing/types';

// Error codes the route API can return, keep in sync with docs/APIv1/route.yml
export enum RouteAPIErrorCodes {
    NoRoutingFound = 'NO_ROUTING_FOUND',
    NoAccessAtOrigin = 'NO_ACCESS_AT_ORIGIN',
    NoAccessAtDestination = 'NO_ACCESS_AT_DESTINATION',
    NoAccessAtOriginAndDestination = 'NO_ACCESS_AT_ORIGIN_AND_DESTINATION',
    NoServiceFromOrigin = 'NO_SERVICE_FROM_ORIGIN',
    NoServiceToDestination = 'NO_SERVICE_TO_DESTINATION',
    InternalError = 'INTERNAL_ERROR'
}

// Maps each internal routing error code to its API error code
const apiErrorCodeByInternalCode: Partial<Record<string, RouteAPIErrorCodes>> = {
    [TrRoutingErrorCodes.NoRoutingFound]: RouteAPIErrorCodes.NoRoutingFound,
    [TrRoutingErrorCodes.NoAccessAtOrigin]: RouteAPIErrorCodes.NoAccessAtOrigin,
    [TrRoutingErrorCodes.NoAccessAtDestination]: RouteAPIErrorCodes.NoAccessAtDestination,
    [TrRoutingErrorCodes.NoAccessAtOriginAndDestination]: RouteAPIErrorCodes.NoAccessAtOriginAndDestination,
    [TrRoutingErrorCodes.NoServiceAtOrigin]: RouteAPIErrorCodes.NoServiceFromOrigin,
    [TrRoutingErrorCodes.NoServiceAtDestination]: RouteAPIErrorCodes.NoServiceToDestination,
    // Errors that are not about the route itself, their details are irrelevant to API users
    [TrRoutingErrorCodes.MissingData]: RouteAPIErrorCodes.InternalError,
    [TrRoutingErrorCodes.DataError]: RouteAPIErrorCodes.InternalError,
    [TrRoutingErrorCodes.QueryError]: RouteAPIErrorCodes.InternalError,
    [TrRoutingErrorCodes.ServerNotRunning]: RouteAPIErrorCodes.InternalError,
    [TrRoutingErrorCodes.OtherError]: RouteAPIErrorCodes.InternalError,
    [RoutingErrorCodes.CalculatorError]: RouteAPIErrorCodes.InternalError,
    // Accessibility map errors, not expected for a route
    [TrRoutingErrorCodes.NoAccessAtPlace]: RouteAPIErrorCodes.InternalError,
    [TrRoutingErrorCodes.NoServiceAtPlace]: RouteAPIErrorCodes.InternalError
} satisfies Record<TrRoutingErrorCodes | RoutingErrorCodes, RouteAPIErrorCodes>;

// Unmapped codes are unexpected, so also an internal error
export const toRouteAPIErrorCode = (internalCode: string): RouteAPIErrorCodes =>
    apiErrorCodeByInternalCode[internalCode] ?? RouteAPIErrorCodes.InternalError;
