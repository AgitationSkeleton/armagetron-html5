/*

*************************************************************************

ArmageTron -- Just another Tron Lightcycle Game in 3D.
Copyright (C) 2000  Manuel Moos (manuel@moosnet.de)

**************************************************************************

This program is free software; you can redistribute it and/or
modify it under the terms of the GNU General Public License
as published by the Free Software Foundation; either version 2
of the License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program; if not, write to the Free Software
Foundation, Inc., 59 Temple Place - Suite 330, Boston, MA  02111-1307, USA.
  
***************************************************************************

*/

#include "rSDL.h"

#include "gServerFavorites.h"

#include "gLogo.h"
#include "gGame.h"

#include "uMenu.h"

#include "tConfiguration.h"
#include "tDirectories.h"

#include "gServerBrowser.h"
#include "nServerInfo.h"

#ifdef CONNECTION_STRESS
static bool sg_ConnectionStress = false;
#endif

#include <sstream>

enum { NUM_FAVORITES = 10 };

//! favorite server information, just to connect
/*
class gServerInfoFavorite: public nServerInfoBase
{
public:
    // construct a server directly with connection name and port
    gServerInfoFavorite( tString const & connectionName, unsigned int port )
    {
        nServerInfoBase::SetConnectionName( connectionName );
        nServerInfoBase::SetPort( port );
    };
};
*/
typedef nServerInfoRedirect gServerInfoFavorite;

static tString sg_ConfName( int ID, char const * prefix, char const * name )
{
    std::stringstream s;
    s << "BOOKMARK_" << prefix << ID+1 << name;

    return tString( s.str().c_str() );
}

//! server favorite: holds connection info and configuration items
class gServerFavorite
{
public:
    friend class gServerFavoritesHolder;

    //! constructor
    gServerFavorite( int ID, char const * prefix )
            : name_( "" )
            , port_( sn_defaultPort )
            , index_( ID )
            , confName_( sg_ConfName( ID, prefix, "_NAME") ,name_ )
            , confAddress_( sg_ConfName( ID, prefix, "_ADDRESS"), address_ )
            , confPort( sg_ConfName( ID, prefix, "_PORT"), port_ )
    {
    }

    //! connects to the server
    void Connect()
    {
        gServerInfoFavorite fav( address_, port_ );

        gLogo::SetDisplayed(false);

        ConnectToServer( &fav );
    }

    //! returns the index in the favorite holder
    int GetIndex()
    {
        return index_;
    }
public:
    tString         name_;        //!< the human readable name
    tString         address_;     //!< connection address
    int             port_;        //!< port to connect to

private:
    int             index_;       //!< index in favorite holder

    tConfItemLine confName_;      //!< configuration item holding the name
    tConfItemLine confAddress_;   //!< configuration item holding the address
    tConfItem<int> confPort;      //!< configuration item holding the port
};

//! server favorites management class: holds an array of servers
class gServerFavoritesHolder
{
public:
    gServerFavoritesHolder( char const * prefix )
    :custom(-1, prefix)
    {
        // generate favorites
        for (int i = NUM_FAVORITES-1; i>=0; --i )
            favorites[i] = new gServerFavorite( i, prefix );
    }

    ~gServerFavoritesHolder()
    {
        // destroy favorites
        for (int i = NUM_FAVORITES-1; i>=0; --i )
            delete favorites[i];
    }

    //! returns the favorite server info with the given index
    gServerFavorite & GetFavorite( int index )
    {
        if ( index == -1 )
            return custom;

        tASSERT( index >=0 && index < NUM_FAVORITES );
        tASSERT( favorites[index] );
        return *favorites[index];
    }

    bool AddFavorite( nServerInfoBase const * server )
    {
        if ( !server )
            return false;
        
        for ( int i = NUM_FAVORITES-1; i>=0; --i )
        {
            gServerFavorite & fav = GetFavorite(i);
            
            if (fav.name_ == "" || fav.name_ == "Empty")
            {
                fav.name_ = tColoredString::RemoveColors(server->GetName());
                fav.address_ = server->GetConnectionName();
                fav.port_ = server->GetPort();
                
                return true;
            }
        }
        
        return false;
}

    bool IsFavorite( nServerInfoBase const * server )
    {
        if ( !server )
            return false;
        
        for ( int i = NUM_FAVORITES-1; i>=0; --i )
        {
            gServerFavorite & fav = GetFavorite(i);
            
            if (fav.name_ != "" && fav.name_ != "Empty" && fav.address_ == server->GetConnectionName() && fav.port_ == static_cast< int >( server->GetPort() ) )
            {
                return true;
            }
        }
        
        return false;
    }
    
private:
    // regular bookmarks
    gServerFavorite * favorites[NUM_FAVORITES];

    // custom connect server
    gServerFavorite custom;
};

// server bookmarks
static gServerFavoritesHolder sg_favoriteHolder("");

// alternative master servers
static gServerFavoritesHolder sg_masterHolder("_MASTER");

//! edit submenu item quitting the parent menu when it's done
class gMenuItemEditSubmenu: public uMenuItemSubmenu
{
public:
    gMenuItemEditSubmenu(uMenu *M,uMenu *s,
                         const tOutput& help)
            : uMenuItemSubmenu( M, s, help )
    {}

    //! enters the submenu
    virtual void Enter()
    {
        // delegate to base
        uMenuItemSubmenu::Enter();

        // exit the parent menu (so we don't have to update the edit menu)
        menu->Exit();
    }
};

//! connect to a favorite server
static void sg_ConnectFavorite( int ID )
{
    sg_favoriteHolder.GetFavorite(ID).Connect();
}

//! browse servers on alternative master server
static void sg_AlternativeMaster( int ID )
{
    // generate suffix for filename
    std::stringstream suffix;
    suffix << "_" << ID;

    // fetch server info
    gServerFavorite & favorite = sg_masterHolder.GetFavorite(ID);
    gServerInfoFavorite fav( favorite.address_, favorite.port_ );

    // browse master info
    gServerBrowser::BrowseSpecialMaster( &fav, suffix.str().c_str() );
}

// current connection function
static INTFUNCPTR sg_Connect = &sg_ConnectFavorite;
// current server holder
static gServerFavoritesHolder * sg_holder = &sg_favoriteHolder;

// current language id prefix
static char const * sg_languageIDPrefix = "$bookmarks_";
// yeah, this could all be more elegant.

// generates a language string item fitting the current situation
static void sg_AddBookmarkString( char const * suffix, tOutput & addTo )
{
    std::ostringstream s;
    s << sg_languageIDPrefix;
    s << suffix;
    addTo << s.str().c_str();
}

// generates a language string item fitting the current situation
static tOutput sg_GetBookmarkString( char const * suffix )
{
    tOutput ret;
    sg_AddBookmarkString( suffix, ret );
    return ret;
}

//! conglomerate of menus and entries for custom connect
class gCustomConnectEntries
{
public:
    void Generate( gServerFavorite & fav, uMenu * menu )
    {
        // prepare output reading "Edit <server name>"
        // create menu items (autodeleted when the edit menu is killed)
        tNEW(uMenuItemFunctionInt) ( menu, sg_GetBookmarkString( "menu_edit_connect_text" ), sg_GetBookmarkString( "menu_edit_connect_help" ), sg_Connect, fav.GetIndex() );
        tNEW(uMenuItemInt)         ( menu,"$network_custjoin_port_text","$network_custjoin_port_help", fav.port_, 0, 0x7fffffff );
        tNEW(uMenuItemString)      ( menu,sg_GetBookmarkString( "menu_address" ),sg_GetBookmarkString( "menu_address_help" ),fav.address_);
    }

    gCustomConnectEntries()
    {
    }

    gCustomConnectEntries( gServerFavorite & fav, uMenu * menu )
    {
        Generate( fav, menu );
    }

    ~gCustomConnectEntries()
    {
    }

private:
};

//! conglomerate of menus and entries
class gServerFavoriteMenuEntries: public gCustomConnectEntries
{
public:
    gServerFavoriteMenuEntries( gServerFavorite & fav, uMenu & edit_menu )
    {
        // prepare output reading "Edit <server name>"
        tString serverName = tColoredString::RemoveColors(fav.name_);
        if ( serverName == "" || serverName == "Empty" )
        {
            std::stringstream s;
            s << "Server " << fav.GetIndex()+1;

            serverName = s.str().c_str();
        }

        tOutput fe;
        fe.SetTemplateParameter(1, serverName);
        sg_AddBookmarkString( "menu_edit_slot", fe );

        // create edit menu
        edit_     = tNEW(uMenu)                (fe);
        editmenu_ = tNEW(gMenuItemEditSubmenu) ( &edit_menu, edit_, fe);

        Generate( fav, edit_ );

        tNEW(uMenuItemString)      ( edit_,sg_GetBookmarkString( "menu_name" ),sg_GetBookmarkString( "menu_name_help" ),fav.name_);
    }

    ~gServerFavoriteMenuEntries()
    {
        delete editmenu_; editmenu_ = 0;
        delete edit_; edit_ = 0;
    }

private:
    uMenu     * edit_;
    uMenuItem * editmenu_;
};

static void sg_GenerateConnectionItems();

// Edit servers submenu funcion
static void sg_EditServers()
{
    int i;

    // create menu
    uMenu edit_menu(sg_GetBookmarkString( "menu_edit" ) );

    // create menu entries
    gServerFavoriteMenuEntries * entries[ NUM_FAVORITES ];
    for ( i = NUM_FAVORITES-1; i>=0; --i )
        entries[i] = tNEW( gServerFavoriteMenuEntries )( sg_holder->GetFavorite(i), edit_menu );

    // enter menu
    edit_menu.Enter();

    // delete menu entries
    for ( i = NUM_FAVORITES-1; i>=0; --i )
        delete entries[i];

    // regenerate parent menu
    sg_GenerateConnectionItems();
}

// ugly hack: functions clearing and filling the connection menu
static uMenu * sg_connectionMenu = 0;
static uMenuItem * sg_connectionMenuItemKeep = 0;
static void sg_ClearConnectionItems()
{
    tASSERT( sg_connectionMenu );

    // delete old connection items
    for ( int i = sg_connectionMenu->NumItems()-1; i>=0; --i )
    {
        uMenuItem * item = sg_connectionMenu->Item(i);
        if ( item != sg_connectionMenuItemKeep )
            delete item;
    }
}
static void sg_GenerateConnectionItems()
{
    tASSERT( sg_connectionMenu );

    // delete old connection items
    sg_ClearConnectionItems();

    // create new connection items
    for ( int i = NUM_FAVORITES-1; i>=0; --i )
    {
        gServerFavorite & fav = sg_holder->GetFavorite(i);

        if (fav.name_ != "" && fav.name_ != "Empty" && fav.address_ != "")
        {
            tOutput fc;
            fc.SetTemplateParameter(1,tColoredString::RemoveColors(fav.name_) );
            sg_AddBookmarkString( "menu_connect", fc );

            tNEW(uMenuItemFunctionInt)(sg_connectionMenu ,fc ,sg_GetBookmarkString( "menu_edit_connect_help" ) , sg_Connect, i );
        }
    }
}

//!TODO for 3.0 or 3.1: phase out this legacy support
static tString sg_customServerName("");
static tConfItemLine sg_serverName_ci("CUSTOM_SERVER_NAME",sg_customServerName);
static int sg_clientPort = 4534;
static tConfItem<int> sg_cport("CLIENT_PORT",sg_clientPort);

//! transfer old custom server name to favorite
static void sg_TransferCustomServer()
{
    if ( sg_customServerName != "" )
    {
        // add custom connect server to favorites
        gServerInfoFavorite server( sg_customServerName, sg_clientPort );
        gServerFavorites::AddFavorite( &server );

        // clear custom connect server
        sg_customServerName = "";
    }
}

static void sg_FavoritesMenu( INTFUNCPTR connect, gServerFavoritesHolder & holder )
{
    sg_Connect = connect;
    sg_holder  = &holder;

    sg_TransferCustomServer();

    uMenu net_menu(sg_GetBookmarkString( "menu" ) );
    sg_connectionMenu = & net_menu;

    uMenuItemFunction edit(&net_menu,sg_GetBookmarkString( "menu_edit" ), sg_GetBookmarkString( "menu_edit_help" ),&sg_EditServers);
    sg_connectionMenuItemKeep = & edit;

    sg_GenerateConnectionItems();
    net_menu.Enter();
    sg_ClearConnectionItems();

    sg_connectionMenuItemKeep = NULL;
    sg_connectionMenu = NULL;
}

// *********************************************************************************************
// *
// *	FavoritesMenu
// *
// *********************************************************************************************
//!
//!
// *********************************************************************************************

void gServerFavorites::FavoritesMenu( void )
{
    sg_languageIDPrefix = "$bookmarks_";
    sg_FavoritesMenu( &sg_ConnectFavorite, sg_favoriteHolder );
}

// *********************************************************************************************
// *
// *	AlternativesMenu
// *
// *********************************************************************************************
//!
//!
// *********************************************************************************************

void gServerFavorites::AlternativesMenu( void )
{
    // load default subcultures
    nServerInfo::DeleteAll();
    nServerInfo::Load( tDirectories::Config(), "subcultures.srv" );

    // add them
    nServerInfo * run = nServerInfo::GetFirstServer();
    while( run )
    {
        if ( !sg_masterHolder.IsFavorite( run ) )
        {
            sg_masterHolder.AddFavorite( run );
        }

        run = run->Next();
    }

    nServerInfo::DeleteAll();

    sg_languageIDPrefix = "$masters_";
    sg_FavoritesMenu( &sg_AlternativeMaster, sg_masterHolder );
}

// *********************************************************************************************
// *
// *	CustomConnectMenu
// *
// *********************************************************************************************
//!
//!
// *********************************************************************************************

void gServerFavorites::CustomConnectMenu( void )
{
    sg_TransferCustomServer();

    uMenu net_menu("$network_custjoin_text");
    sg_connectionMenu = & net_menu;

    gServerFavorite & fav = sg_favoriteHolder.GetFavorite(-1);
    
    // create menu entries
    sg_languageIDPrefix = "$bookmarks_";
    sg_Connect = &sg_ConnectFavorite;
    gCustomConnectEntries submenu( fav, &net_menu );

    net_menu.Enter();
}

// *********************************************************************************************
// *
// *	AddFavorite
// *
// *********************************************************************************************
//!
//!		@param	server	 the server to add to the favorites
//!     @return true if successful, false if favorite list is full
//!
// *********************************************************************************************

bool gServerFavorites::AddFavorite( nServerInfoBase const * server )
{
    return sg_favoriteHolder.AddFavorite( server );
}

// *********************************************************************************************
// *
// *	IsFavorite
// *
// *********************************************************************************************
//!
//!		@param	server	server to check whether it is bookmarked
//!		@return		    true if the server is in the list of favorites
//!
// *********************************************************************************************

bool gServerFavorites::IsFavorite( nServerInfoBase const * server )
{
    return sg_favoriteHolder.IsFavorite( server );
}


#if defined(__EMSCRIPTEN__) && !defined(DEDICATED)
// ===========================================================================
// Armagetron_HTML5: THE PAGE'S SHELL AND DIRECT JOINS.
//
// ?connect=host:port (WEB_CONNECT, web/page/page-config.js) joins a server when
// the first main menu opens. WEB_SHELL 1 means our page (web/page/shell-ui.js)
// draws the menus: the game's own menus still run underneath -- they are how the
// game waits between games -- but draw nothing (uMenu.cpp, AA_WEB_SHELL_HIDES_MENUS),
// and the page drives the game through the aa_web_shell_* exports below:
//
//   aa_web_shell_play(1, "")          start a local game (with the SP_* settings)
//   aa_web_shell_play(2, "host:port") join a server
//   aa_web_shell_play(3, "")          host a local game (web/page/lan.js has set up the links)
//                                     (asked for during a game, each leaves it first)
//   aa_web_shell_games()              how many of those starts have happened
//   aa_web_shell_leave()              end the local game / leave the server
//   aa_web_shell_config("LINE")       apply one config line, between frames
//   aa_web_shell_state()              0 starting, 1 at the menus, 2 local game, 3 online
//
// HOW A START REACHES THE GAME. Starting a game is a blocking loop, so it must
// begin where the menus would begin one, not from inside a frame. A play request
// sets uMenu::exitToMain, every open menu returns, and MainMenu() is entered
// again (the web build loops on it, AA_WEB_MAIN_MENU_FOREVER), whose first line
// calls sg_WebAutoConnect() below; that clears exitToMain and starts the game.
// When the game ends, MainMenu() carries on into its (invisible) menu.
//
// None of these settings is saved to user.cfg.
// ===========================================================================
#include "nSocket.h"
#include "ePlayer.h"
#include "eTeam.h"
#include "eNetGameObject.h"
#include "eTimer.h"
#include "rScreen.h"
#include <cstdlib>
#include <deque>
#include <sstream>
#include <string>
#include <emscripten.h>

bool sg_WebInGame(); // src/tron/gGame.cpp
void ret_to_MainMenu(); // src/tron/gGame.cpp

namespace
{
class gWebConnectItem: public tConfItemLine
{
public:
    gWebConnectItem( char const * title, tString & s ): tConfItemBase( title ), tConfItemLine( title, s ) {}
    virtual bool Save(){ return false; }
};
class gWebShellItem: public tConfItem<bool>
{
public:
    gWebShellItem( char const * title, bool & b ): tConfItemBase( title ), tConfItem<bool>( title, b ) {}
    virtual bool Save(){ return false; }
};
}

static tString sg_webConnect;
static gWebConnectItem sg_webConnectConf( "WEB_CONNECT", sg_webConnect );

static bool sg_webShell = true; // the page writes WEB_SHELL 0 for ?shell=0
static gWebShellItem sg_webShellConf( "WEB_SHELL", sg_webShell );

static bool sg_webPlayLocal = false;     // a local game was asked for
static bool sg_webHost = false;          // hosting a local game was asked for
static bool sg_webLeave = false;         // leaving the current game was asked for
static bool sg_webPlayAsked = false;     // a start waits for the queued config lines
static bool sg_webPlayAfterLeave = false; // a start asked for in a game waits for the menus
static int sg_webGames = 0;              // starts so far (the page tells its games apart by it)
static bool sg_webAtMenus = false;       // the main menu has been reached at least once
static std::deque< std::string > sg_webConfigQueue; // lines to apply between frames

bool sg_WebShellActive()
{
    return sg_webShell;
}

bool sg_WebConnectPending()
{
    return sg_webConnect.Len() > 1;
}

static void sg_WebJoin( tString const & target )
{
    // the same refusal the network menu gives without a working ?bridge=
    if ( !eWebNet::Ready() ) { eWebNet::ReportNoBridge(); return; }

    tString host = target;
    int port = sn_defaultPort;
    int colon = target.StrPos( ":" );
    if ( colon > 0 )
    {
        host = target.SubStr( 0, colon );
        port = atoi( target.SubStr( colon + 1 ) );
        if ( port <= 0 || port > 65535 )
            port = sn_defaultPort;
    }

    con << "Joining " << host << ":" << port << "\n";
    emscripten_log( EM_LOG_CONSOLE, "[SHELL] joining %s:%d", (char const *)host, port );
    gServerInfoFavorite server( host, port );
    gLogo::SetDisplayed( false );
    ConnectToServer( &server );
}

// The one server the web build offers in the classic menus (gGame.cpp net_game). The
// public relay only carries players to this server, so the classic menus have no
// server browser, bookmarks or custom address. A self-hosted page can point both at
// its own server: WEB_HOME_SERVER / WEB_HOME_NAME (not saved).
static tString sg_webHomeServer( "play.viosarcade.xyz:4534" );
static gWebConnectItem sg_webHomeServerConf( "WEB_HOME_SERVER", sg_webHomeServer );
static tString sg_webHomeName( "Vio's Arcade" );
static gWebConnectItem sg_webHomeNameConf( "WEB_HOME_NAME", sg_webHomeName );

tString const & sg_WebHomeName()
{
    return sg_webHomeName;
}

void sg_WebJoinHome()
{
    if ( sg_webHomeServer.Len() > 1 )
        sg_WebJoin( sg_webHomeServer );
}

// Called on the first line of MainMenu() (gGame.cpp, AA_WEB_AUTOCONNECT_IF).
void sg_WebAutoConnect()
{
    sg_webAtMenus = true;
    uMenu::exitToMain = false;   // set by a play request to bring us here
    if ( sg_webShell )
        gLogo::SetDisplayed( false );

    if ( sg_webPlayLocal || sg_webHost || sg_webConnect.Len() > 1 )
        ++sg_webGames;

    if ( sg_webPlayLocal )
    {
        sg_webPlayLocal = false;
        emscripten_log( EM_LOG_CONSOLE, "[SHELL] starting a local game" );
        gLogo::SetDisplayed( false );
        sg_SinglePlayerGame();
        return;
    }

    if ( sg_webHost )
    {
        sg_webHost = false;
        if ( !eWebNet::CanHost() )
        {
            emscripten_log( EM_LOG_CONSOLE, "[SHELL] cannot host: no local game set up" );
            return;
        }
        emscripten_log( EM_LOG_CONSOLE, "[SHELL] hosting a local game" );
        gLogo::SetDisplayed( false );
        sg_HostGame();
        return;
    }

    tString target = sg_webConnect;
    sg_webConnect = "";
    if ( target.Len() > 1 )
        sg_WebJoin( target );
}

// Between frames: queued config lines, then a requested leave.
static void sg_WebShellFrame()
{
    // lines queued for a start that waits for a game to end are for that start,
    // not for the game still running: they wait with it
    bool holdQueue = sg_webPlayAfterLeave && sg_WebInGame();
    while ( !holdQueue && !sg_webConfigQueue.empty() )
    {
        std::istringstream s( sg_webConfigQueue.front() );
        sg_webConfigQueue.pop_front();
        tCurrentAccessLevel level( tAccessLevel_Owner, true );
        tConfItemBase::LoadLine( s );
    }
    // a start unwinds the menus only after the lines queued before it are applied
    if ( sg_webPlayAsked )
    {
        sg_webPlayAsked = false;
        uMenu::exitToMain = true; // unwind the (invisible) menus to MainMenu()
    }
    if ( sg_webLeave )
    {
        sg_webLeave = false;
        if ( sg_WebInGame() )
        {
            emscripten_log( EM_LOG_CONSOLE, "[SHELL] leaving the game" );
            ret_to_MainMenu();
        }
    }
    // a start asked for during a game (the title screen's bot match): once that
    // game is gone, the start goes ahead like one asked for at the menus
    if ( sg_webPlayAfterLeave && !sg_WebInGame() )
    {
        sg_webPlayAfterLeave = false;
        uMenu::exitToMain = true;
    }
}
static rPerFrameTask sg_webShellTask( &sg_WebShellFrame );

extern "C" EMSCRIPTEN_KEEPALIVE void aa_web_shell_play( int mode, char const * target )
{
    bool inGame = sg_WebInGame();
    if ( mode == 1 )
        sg_webPlayLocal = true;
    else if ( mode == 3 )
        sg_webHost = true;
    else if ( mode == 2 && target && target[0] )
        sg_webConnect = target;
    else
        return;
    if ( inGame )
    {
        // leave this game first; the start follows when it is gone
        sg_webLeave = true;
        sg_webPlayAfterLeave = true;
        return;
    }
    sg_webPlayAsked = true; // sg_WebShellFrame sets exitToMain after the config queue
}

// How many games the page has started (local, hosted or joined): the page tells
// the title screen's bot match from the game it asked for next by this.
extern "C" EMSCRIPTEN_KEEPALIVE int aa_web_shell_games( void )
{
    return sg_webGames;
}

extern "C" EMSCRIPTEN_KEEPALIVE void aa_web_shell_leave( void )
{
    sg_webLeave = true;
}

extern "C" EMSCRIPTEN_KEEPALIVE void aa_web_shell_config( char const * line )
{
    if ( line && line[0] && sg_webConfigQueue.size() < 256 )
        sg_webConfigQueue.push_back( line );
}

extern "C" EMSCRIPTEN_KEEPALIVE int aa_web_shell_state( void )
{
    if ( sg_WebInGame() )
        return sn_GetNetState() == nCLIENT ? 3 : 2;
    return sg_webAtMenus ? 1 : 0;
}

// Armagetron_HTML5: the page's pause menu stops the clock in an offline game.
// Only offline: online, and when hosting a local game, others are playing too.
extern "C" EMSCRIPTEN_KEEPALIVE void aa_web_shell_pause( int on )
{
    if ( on && sn_GetNetState() != nSTANDALONE )
        return;
    se_PauseGameTimer( on != 0, eTIMER_PAUSE_MENU );
}

// Armagetron_HTML5: human players in the game (a hosted local game's lobby shows it)
extern "C" EMSCRIPTEN_KEEPALIVE int aa_web_player_count( void )
{
    int n = 0;
    for ( int i = se_PlayerNetIDs.Len() - 1; i >= 0; --i )
        if ( se_PlayerNetIDs( i ) && se_PlayerNetIDs( i )->IsHuman() )
            ++n;
    return n;
}

// Armagetron_HTML5: everyone in the game, for an online room's slots and list
// (web/page/online.js): a JSON array of {n: name, c: "#rrggbb" (the cycle's
// colour), t: "#rrggbb" (the team's, or ""), tn: team name, ai: 0|1, a: alive
// 0|1, s: score, l: the name the ladder log uses, me: 1 for a player of this
// page}. Names are the plain ones, without colour codes.
extern "C" EMSCRIPTEN_KEEPALIVE char const * aa_web_lobby_players( void )
{
    static std::string out;
    out = "[";
    auto hex = []( int r, int g, int b )
    {
        auto c = []( int v ) { v = v < 0 ? 0 : v > 15 ? 15 : v; return v * 17; };
        char buf[ 8 ];
        snprintf( buf, sizeof buf, "#%02x%02x%02x", c( r ), c( g ), c( b ) );
        return std::string( buf );
    };
    auto quote = []( tString const & s )
    {
        std::string q = "\"";
        for ( char const * p = s; p && *p; ++p )
        {
            unsigned char ch = (unsigned char)*p;
            if ( ch == '"' || ch == '\\' ) { q += '\\'; q += (char)ch; }
            else if ( ch >= 32 && ch < 127 ) q += (char)ch;
        }
        return q + "\"";
    };
    bool first = true;
    for ( int i = 0; i < se_PlayerNetIDs.Len() && i < 64; ++i )
    {
        ePlayerNetID * p = se_PlayerNetIDs( i );
        if ( !p )
            continue;
        eTeam * team = p->CurrentTeam();
        eNetGameObject * o = p->Object();
        std::ostringstream row;
        row << ( first ? "" : "," ) << "{\"n\":" << quote( p->GetName() )
            << ",\"c\":\"" << hex( p->r, p->g, p->b ) << "\""
            << ",\"t\":\"" << ( team ? hex( team->R(), team->G(), team->B() ) : std::string() ) << "\""
            << ",\"tn\":" << quote( team ? team->Name() : tString() )
            << ",\"ai\":" << ( p->IsHuman() ? 0 : 1 )
            << ",\"a\":" << ( o && o->Alive() ? 1 : 0 )
            << ",\"s\":" << p->Score()
            << ",\"l\":" << quote( p->GetLogName() )
            << ",\"me\":" << ( p->IsHuman() && p->Owner() == sn_myNetID ? 1 : 0 ) << "}";
        out += row.str();
        first = false;
    }
    out += "]";
    return out.c_str();
}

// 1 while the game has one of its own menus open in a game (the chat line on T,
// the console): the page then leaves Escape to the game, which closes it.
extern "C" EMSCRIPTEN_KEEPALIVE int aa_web_shell_menu_open( void )
{
    return ( sg_WebInGame() && uMenu::MenuActive() ) ? 1 : 0;
}
#endif
