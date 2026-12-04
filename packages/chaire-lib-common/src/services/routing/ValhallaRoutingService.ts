/*
 * Copyright 2022, Polytechnique Montreal and contributors
 *
 * This file is licensed under the MIT License.
 * License text available at https://opensource.org/licenses/MIT
 */
import * as turf from '@turf/turf';
import type osrm from 'osrm';

import type GeoJSON from 'geojson';

import * as RoutingService from './RoutingService';
import serviceLocator from '../../utils/ServiceLocator';
import { _isBlank } from '../../utils/LodashExtensions';
import Preferences from '../../config/Preferences';
import * as Status from '../../utils/Status';
import { ceilToPositiveInteger } from '../../utils/MathUtils';

// Since Valhalla has a parameter to output results in OSRM format, we can re-use the OSRM parsing functions
import { osrmRouteToResult } from './OSRMRoutingService';

const defaultRoutingRadiusMeters = 20;

/**
 * This class provides routing services using the OSRM backend
 *
 * FIXME: Clarify the map match algorithm, the code here does not work, somewhat
 * copy-pasted from updateGeography
 */
export default class ValhallaRoutingService extends RoutingService.default {
    private processRoutingResult(
        routingResult: Status.Status<osrm.RouteResults>
    ): RoutingService.RouteResults {
        const osrmResult = Status.unwrap(routingResult);

        return {
            waypoints: osrmResult.waypoints
                ? osrmResult.waypoints.map((tp) =>
                      tp ? turf.point(tp.location).geometry : null
                  )
                : [],
            routes: osrmResult.routes.map(osrmRouteToResult)
        };
    }

    private async callRoute(
        params: RoutingService.RouteParameters
    ): Promise<Status.Status<osrm.RouteResults>> {
        return new Promise((resolve) => {
            serviceLocator.socketEventManager.emit(
                'service.routing.route',
                params,
                (routingResult: Status.Status<osrm.RouteResults>) => resolve(routingResult)
            );
        });
    }
        
    private async callValhallaIsochrone(
        params: RoutingService.IsochroneParameters
    ): Promise<Status.Status<RoutingService.IsochroneResults>> {
        return new Promise((resolve) => {
            serviceLocator.socketEventManager.emit(
                'service.routing.isochrone',
                params,
                (routingResult: Status.Status<RoutingService.IsochroneResults>) => resolve(routingResult)
            );
        });
    }

    public async mapMatch(
        params: RoutingService.MapMatchParameters
    ): Promise<RoutingService.MapMatchingResults> {
        throw new Error('Valhalla map matching is not implemented yet');
    }

    public async route(
        params: RoutingService.RouteParameters
    ): Promise<RoutingService.RouteResults> {
        const routingResult = await this.callRoute({
            ...params,
            engine: params.engine ?? 'valhalla'
        });

        return this.processRoutingResult(routingResult);
    }

    public async tableFrom(
        params: RoutingService.TableFromParameters
    ): Promise<RoutingService.TableResults> {
        const tableResult = await new Promise<Status.Status<RoutingService.TableResults>>((resolve) => {
            serviceLocator.socketEventManager.emit(
                'service.routing.tableFrom',
                { ...params, engine: params.engine ?? 'valhalla' },
                (result: Status.Status<RoutingService.TableResults>) => resolve(result)
            );
        });

        return Status.unwrap(tableResult);
    }

    public async tableTo(
        params: RoutingService.TableToParameters
    ): Promise<RoutingService.TableResults> {
        const tableResult = await new Promise<Status.Status<RoutingService.TableResults>>((resolve) => {
            serviceLocator.socketEventManager.emit(
                'service.routing.tableTo',
                { ...params, engine: params.engine ?? 'valhalla' },
                (result: Status.Status<RoutingService.TableResults>) => resolve(result)
            );
        });

        return Status.unwrap(tableResult);
    }

    public async isochrone(
        params: RoutingService.IsochroneParameters
    ): Promise<RoutingService.IsochroneResults> {
        const routingResult = await this.callValhallaIsochrone(params);
        return Status.unwrap(routingResult);
    }
}